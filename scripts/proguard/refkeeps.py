import zipfile, os, struct, sys
def class_refs(data):
    if data[:4] != b'\xca\xfe\xba\xbe': return set()
    pos = 8
    cp_count, = struct.unpack_from('>H', data, pos); pos += 2
    cp = [None]*cp_count
    i = 1
    while i < cp_count:
        tag = data[pos]; pos += 1
        if tag == 1:
            ln, = struct.unpack_from('>H', data, pos); pos += 2
            cp[i] = data[pos:pos+ln].decode('utf-8','replace'); pos += ln
        elif tag == 7:
            ni, = struct.unpack_from('>H', data, pos); pos += 2
            cp[i] = ('CLASS', ni)
        elif tag in (5,6): pos += 8; i += 1
        elif tag in (3,4,9,10,11,12,17,18): pos += 4
        elif tag in (8,13,16,19,20): pos += 2
        elif tag == 15: pos += 3
        else: break
        i += 1
    out=set()
    for e in cp:
        if isinstance(e, tuple):
            name = cp[e[1]]
            if isinstance(name,str) and '/' in name and not name.startswith('['):
                out.add(name.replace('/','.'))
    return out

def jar_refs(path):
    refs=set()
    z=zipfile.ZipFile(path)
    for n in z.namelist():
        if n.endswith('.class'):
            try: refs |= class_refs(z.read(n))
            except Exception: pass
    return refs

def jar_classes(path):
    z=zipfile.ZipFile(path)
    return {n[:-6].replace('/','.') for n in z.namelist() if n.endswith('.class')}

if __name__=='__main__':
    LIB=os.environ.get('PG_LIB','baseline-app/lib')
    base=os.environ.get('PG_WORK','shrink3')
    untouched=open(base+'/untouched.txt').read().split()
    shrinkable=open(base+'/shrinkable.txt').read().split()
    available=set()
    for j in shrinkable: available |= jar_classes(os.path.join(LIB,j))
    refs=set()
    for j in untouched:
        refs |= jar_refs(os.path.join(LIB,j))
    keep = set(refs & available)
    # Classes named as strings in resource files (aot.factories, spring.factories,
    # .imports, services, XML) are loaded reflectively by name; keep them too.
    import re
    pat = re.compile(r'[a-zA-Z][\w]*(?:\.[\w$]+){2,}')
    res_hits=set()
    for j in untouched+shrinkable:
        z=zipfile.ZipFile(os.path.join(LIB,j))
        for n in z.namelist():
            if n.endswith('.class'): continue
            try: txt=z.read(n).decode('utf-8','ignore')
            except Exception: continue
            for m in pat.findall(txt):
                if m in available: res_hits.add(m)
    keep |= res_hits
    # Two-pass: CONSTANT_String literals in classes that SURVIVED the previous
    # ProGuard pass (out/) naming available classes. ImportSelector results and
    # Class.forName("...") calls use ldc string constants, invisible to bytecode
    # reference marking. Restricting to CONSTANT_String values (not every Utf8
    # in descriptors/signatures) keeps this precise and small.
    import struct as _st
    def string_literals(data):
        if data[:4] != b'\xca\xfe\xba\xbe': return set()
        pos=8; cp_count,=_st.unpack_from('>H',data,pos); pos+=2
        cp=[None]*cp_count; strs=[]
        i=1
        while i<cp_count:
            tag=data[pos]; pos+=1
            if tag==1:
                ln,=_st.unpack_from('>H',data,pos); pos+=2
                cp[i]=data[pos:pos+ln].decode('utf-8','replace'); pos+=ln
            elif tag==7:
                ni,=_st.unpack_from('>H',data,pos); pos+=2; cp[i]=('CLASS',ni)
            elif tag==8:
                si,=_st.unpack_from('>H',data,pos); pos+=2; cp[i]=('STR',si); strs.append(si)
            elif tag in (5,6): pos+=8; i+=1
            elif tag in (3,4,9,10,11,12,17,18): pos+=4
            elif tag in (8,13,16,19,20): pos+=2
            elif tag==15: pos+=3
            else: break
            i+=1
        out=set()
        for si in strs:
            v=cp[si]
            if isinstance(v,str): out.add(v)
        return out
    kept_prev=set()
    outdir=base+'/out'
    if os.path.isdir(outdir):
        for j in os.listdir(outdir):
            if j.endswith('.jar'):
                kept_prev |= jar_classes(os.path.join(outdir,j))
    for j in untouched:
        kept_prev |= jar_classes(os.path.join(LIB,j))
    str_keep=set()
    if kept_prev:
        scan_sources=[os.path.join(outdir,j) for j in os.listdir(outdir) if j.endswith('.jar')] + \
                     [os.path.join(LIB,j) for j in untouched]
        for path in scan_sources:
            z=zipfile.ZipFile(path)
            for n in z.namelist():
                if not n.endswith('.class'): continue
                try: data=z.read(n)
                except Exception: continue
                for tok in string_literals(data):
                    if tok in available: str_keep.add(tok)
    additions = str_keep - kept_prev
    print(f'string-literal additions beyond previous pass: {len(additions)}')
    keep |= str_keep
    keep = sorted(keep)
    print(f'string-token keeps: {len(str_keep)}')
    print(f'library-referenced classes to keep: {len(keep)} of {len(available)} available (resource-named {len(res_hits)})')

def closure_keeps():
    import re
    LIB=os.environ.get('PG_LIB','baseline-app/lib')
    base=os.environ.get('PG_WORK','shrink3')
    untouched=open(base+'/untouched.txt').read().split()
    shrinkable=open(base+'/shrinkable.txt').read().split()
    # map class -> (jar, entry name)
    cmap={}
    for j in shrinkable+untouched:
        z=zipfile.ZipFile(os.path.join(LIB,j))
        for n in z.namelist():
            if n.endswith('.class'):
                cmap.setdefault(n[:-6].replace('/','.'), (j,n))
    available=set()
    for j in shrinkable:
        available |= jar_classes(os.path.join(LIB,j))
    # seeds: classes referenced by untouched jars + keep-all pkgs + services/imports/factories lines in partitioned.pro
    seeds=set()
    for j in untouched:
        seeds |= jar_refs(os.path.join(LIB,j))
    pro=open(base+'/partitioned.pro').read()
    for m in re.finditer(r'-keep class ([\w.$]+) \{', pro):
        seeds.add(m.group(1))
    KEEP_ALL_PKGS = ["org.hibernate.","org.eclipse.jetty.","com.fasterxml.jackson.","tools.jackson.",
     "org.apache.pdfbox.","org.apache.fontbox.","software.amazon.awssdk.","io.lettuce.",
     "org.apache.poi.","org.apache.batik.","org.mozilla.javascript.","org.verapdf.",
     "org.opensaml.","com.zaxxer.hikari.","io.netty.","org.apache.httpcomponents.",
     "io.swagger.","org.springdoc.","com.google.crypto.tink.","org.apache.commons.logging.",
     "org.jboss.logging.","org.telegram.","com.github.jaiimageio.",
     "com.twelvemonkeys.imageio.plugins.","technology.tabula.","org.apache.xmlbeans.",
     "software.amazon.eventstream.","com.stirling.","stirling.software.jpdfium.","ai.onnxruntime.","stirling."]
    for c in cmap:
        if any(c.startswith(p) for p in KEEP_ALL_PKGS): seeds.add(c)
    # BFS closure over ALL constant-pool class refs (includes annotation element values)
    visited=set(seeds)
    frontier=set(seeds)
    cache={}
    def refs_of(cls):
        if cls in cache: return cache[cls]
        loc=cmap.get(cls)
        if not loc: cache[cls]=set(); return set()
        j,n=loc
        z=zipfile.ZipFile(os.path.join(LIB,j))
        r=class_refs(z.read(n))
        cache[cls]=r; return r
    while frontier:
        nxt=set()
        for c in frontier:
            for r in refs_of(c):
                if r not in visited:
                    visited.add(r); nxt.add(r)
        frontier=nxt
    keep=sorted(visited & available)
    def nested_variants(c):
        parts=c.replace('$','.').split('.')
        out=set()
        for i in range(1,len(parts)):
            out.add('.'.join(parts[:i+1]) + ''.join('$'+x for x in parts[i+1:]) if i+1<len(parts) else '.'.join(parts))
        out.add(c); out.add('.'.join(parts))
        return sorted(out)
    with open(base+'/refkeeps.pro','w') as f:
        for c in keep:
            for v in nested_variants(c): f.write(f'-keep class {v} {{ *; }}\n')
    print(f'closure keeps: {len(keep)} (visited {len(visited)}, available {len(available)})')

if __name__=='__main__' and len(sys.argv)>1 and sys.argv[1]=='closure':
    closure_keeps()
