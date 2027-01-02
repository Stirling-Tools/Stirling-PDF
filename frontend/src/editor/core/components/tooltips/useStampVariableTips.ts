import { createElement, Fragment, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { SidebarTooltipContent } from "@editor/types/tips";
import {
  stampTextExamples,
  stampVariableGroups,
} from "@editor/components/tools/addStamp/stampVariables";

const code = (text: string) => createElement("code", null, text);

/** Renders the `<code>` markers used in the translated stamp help strings. */
function renderCodeMarkup(text: string): ReactNode {
  return text.split(/(<code>[\s\S]*?<\/code>)/g).map((part, index) => {
    const match = /^<code>([\s\S]*?)<\/code>$/.exec(part);
    return match ? createElement("code", { key: index }, match[1]) : part;
  });
}

/** What stamp text prints and every @ variable it can hold, for the variable picker's help link. */
export const useStampVariableTips = (): SidebarTooltipContent => {
  const { t } = useTranslation();

  return {
    header: {
      title: t("AddStampRequest.stampText", "Stamp Text"),
    },
    tips: [
      {
        title: t("AddStampRequest.stampTextTips.title", "What gets printed"),
        description: t(
          "AddStampRequest.stampTextTips.description",
          "This text is printed on every stamped page. Words that start with @ are variables, filled in when the stamp is applied.",
        ),
        bullets: [
          renderCodeMarkup(
            t(
              "AddStampRequest.stampTextTips.newLine",
              "Type <code>\\n</code> to start a new line",
            ),
          ),
          renderCodeMarkup(
            t(
              "AddStampRequest.stampTextTips.literalAt",
              "Type <code>@@</code> for a literal @",
            ),
          ),
        ],
      },
      ...stampVariableGroups(t).map((group) => ({
        title: group.title,
        bullets: group.variables.map((variable, index) =>
          createElement(
            Fragment,
            { key: `${variable.tokens.join("")}-${index}` },
            variable.tokens.map((token, tokenIndex) =>
              createElement(
                Fragment,
                { key: `${token}-${tokenIndex}` },
                tokenIndex > 0 ? " " : null,
                code(token),
              ),
            ),
            ` — ${variable.description}`,
          ),
        ),
      })),
      {
        title: t("AddStampRequest.examples", "Examples"),
        bullets: stampTextExamples(t).map((example, index) =>
          createElement(
            Fragment,
            { key: `${example.text}-${index}` },
            code(example.text),
            example.note ? ` (${example.note})` : null,
          ),
        ),
      },
    ],
  };
};
