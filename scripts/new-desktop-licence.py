#!/usr/bin/env python3
# Issues an offline desktop licence with its version range signed into the key.
# Usage: KEYGEN_TOKEN=... python3 scripts/new-desktop-licence.py --policy desktop --versions 3.5-3.8 --company acme
import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

DEFAULT_ACCOUNT = "e5430f69-e834-4ae4-befd-b602aae5f372"
API_BASE = os.environ.get("KEYGEN_API_BASE", "https://api.keygen.sh")
# 3.5.0, 3.5, 3.x, 3, or a range of those such as 3.5-3.8
VERSION_PART = r"\d+(?:\.\d+)*(?:\.x)?"
VERSIONS_RE = re.compile(rf"^{VERSION_PART}(?:-{VERSION_PART})?$", re.IGNORECASE)


class KeygenError(Exception):
    pass


class Keygen:
    def __init__(self, account, token):
        self.base = f"{API_BASE}/v1/accounts/{account}"
        self.token = token

    def request(self, method, path, body=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, method=method)
        req.add_header("Authorization", f"Bearer {self.token}")
        req.add_header("Accept", "application/vnd.api+json")
        if data is not None:
            req.add_header("Content-Type", "application/vnd.api+json")
        try:
            with urllib.request.urlopen(req) as resp:
                return resp.status, json.loads(resp.read() or b"{}")
        except urllib.error.HTTPError as err:
            payload = err.read()
            if err.code == 404:
                return 404, None
            try:
                errors = json.loads(payload).get("errors", [])
                detail = "; ".join(f"{e.get('title', '')}: {e.get('detail', '')}".strip(": ") for e in errors)
            except ValueError:
                detail = payload.decode(errors="replace")
            raise KeygenError(f"{method} {path} failed ({err.code}): {detail}") from None

    def list_all(self, path):
        items, page = [], 1
        while True:
            sep = "&" if "?" in path else "?"
            _, body = self.request("GET", f"{path}{sep}page[size]=100&page[number]={page}")
            batch = body.get("data", [])
            items.extend(batch)
            if len(batch) < 100:
                return items
            page += 1


def find_policy(api, policy):
    matches = [p for p in api.list_all("/policies") if p["id"] == policy or p["attributes"].get("name") == policy]
    if len(matches) != 1:
        raise KeygenError(f"Expected one policy named '{policy}', found {len(matches)}")
    return matches[0]


def ensure_group(api, name):
    for group in api.list_all("/groups"):
        if group["attributes"].get("name") == name:
            return group, False
    _, body = api.request("POST", "/groups", {"data": {"type": "groups", "attributes": {"name": name}}})
    return body["data"], True


def ensure_user(api, email, first_name, last_name, group):
    status, body = api.request("GET", f"/users/{urllib.parse.quote(email)}")
    if status != 404:
        return body["data"], False
    attributes = {"email": email}
    if first_name:
        attributes["firstName"] = first_name
    if last_name:
        attributes["lastName"] = last_name
    data = {"type": "users", "attributes": attributes}
    if group:
        data["relationships"] = {"group": {"data": {"type": "groups", "id": group["id"]}}}
    _, body = api.request("POST", "/users", {"data": data})
    return body["data"], True


def main():
    parser = argparse.ArgumentParser(description="Issue an offline Stirling-PDF desktop licence key.")
    parser.add_argument("--policy", default="desktop", help="Keygen desktop policy name or id (default: desktop)")
    parser.add_argument(
        "--versions", required=True, help="App versions the key covers: 3.5.0, 3.5, 3.x or a range like 3.5-3.8"
    )
    parser.add_argument("--company", help="Company name; prefixed onto the plan and used as the licence name")
    parser.add_argument("--email", help="Owner's email; the Keygen user is created if missing")
    parser.add_argument("--first-name", help="First name when creating the user")
    parser.add_argument("--last-name", help="Last name when creating the user")
    parser.add_argument("--group", help="Keygen group name; created if missing")
    parser.add_argument("--expiry", help="Expiry date (YYYY-MM-DD, UTC); defaults to the policy duration")
    parser.add_argument("--out", help="Also write a stirling-provisioning.json to this path (macOS/Linux/MDM)")
    parser.add_argument("--account", default=DEFAULT_ACCOUNT)
    parser.add_argument("--token", default=os.environ.get("KEYGEN_TOKEN"))
    args = parser.parse_args()
    if not args.token:
        parser.error("set KEYGEN_TOKEN or pass --token")

    api = Keygen(args.account, args.token)
    policy = find_policy(api, args.policy)
    if "desktop" not in policy["attributes"]["name"].lower():
        raise KeygenError(f"Policy '{policy['attributes']['name']}' is not a desktop policy")
    if not VERSIONS_RE.match(args.versions):
        raise KeygenError(f"Versions '{args.versions}' must look like 3.5.0, 3.5, 3.x or 3.5-3.8")
    if args.company and not re.fullmatch(r"[A-Za-z0-9._-]+", args.company):
        raise KeygenError(f"Company '{args.company}' may only use letters, digits, '.', '_' and '-'")
    plan = f"desktop-{args.versions.lower()}"
    if args.company:
        plan = f"{args.company}-{plan}"

    group, group_created = ensure_group(api, args.group) if args.group else (None, False)
    user, user_created = (
        ensure_user(api, args.email, args.first_name, args.last_name, group) if args.email else (None, False)
    )

    # Keygen fills the {{...}} values and signs this text as the key
    key_data = json.dumps(
        {
            "email": "{{email}}",
            "policy": "{{policy}}",
            "id": "{{id}}",
            "created": "{{created}}",
            "expiry": "{{expiry}}",
            # Last, so no templated value can shadow it as a duplicate key
            "plan": plan,
        },
        separators=(",", ":"),
    )
    attributes = {"key": key_data}
    if args.company:
        attributes["name"] = args.company
    if args.expiry:
        attributes["expiry"] = f"{args.expiry}T00:00:00.000Z"
    relationships = {"policy": {"data": {"type": "policies", "id": policy["id"]}}}
    if user:
        relationships["owner"] = {"data": {"type": "users", "id": user["id"]}}
    if group:
        relationships["group"] = {"data": {"type": "groups", "id": group["id"]}}
    _, body = api.request(
        "POST",
        "/licenses",
        {"data": {"type": "licenses", "attributes": attributes, "relationships": relationships}},
    )
    licence = body["data"]
    key = licence["attributes"]["key"]
    labelled = f"{plan}_{key}"

    def note(created):
        return " (created)" if created else " (existing)"

    print()
    print("Stirling-PDF desktop licence issued")
    print("-----------------------------------")
    print(f"Plan      : {plan}")
    print(f"Policy    : {policy['attributes']['name']} ({policy['id']})")
    print(f"Licence   : {licence['id']}")
    print(f"Expiry    : {licence['attributes'].get('expiry') or 'never'}")
    if user:
        print(f"Owner     : {user['attributes']['email']}{note(user_created)}")
    if group:
        print(f"Group     : {group['attributes']['name']}{note(group_created)}")
    print()
    print("Key to give the customer:")
    print()
    print(labelled)
    print()
    print("Windows install:")
    print(f'  msiexec /i Stirling-PDF.msi STIRLING_LICENSE_KEY="{labelled}"')
    print()
    print("macOS / Linux / MDM: save this as stirling-provisioning.json")
    print("  macOS: /Library/Application Support/Stirling-PDF/   Linux: /etc/stirling-pdf/")
    print(f'  {{"licenseKey": "{labelled}"}}')
    if args.out:
        with open(args.out, "w", encoding="utf-8") as handle:
            json.dump({"licenseKey": labelled}, handle, indent=2)
            handle.write("\n")
        print(f"\nWrote {args.out}")


if __name__ == "__main__":
    try:
        main()
    except KeygenError as err:
        print(f"Error: {err}", file=sys.stderr)
        sys.exit(1)
