import os, shutil, zipfile, sys
lib=os.environ.get('PG_LIB','baseline-app/lib')
out=os.environ.get('PG_OUT',os.path.join(os.environ.get('PG_WORK','shrink3'),'out'))
boot=os.environ.get('PG_BOOT',os.path.join(os.environ.get('PG_WORK','shrink3'),'boot-lib'))
shutil.rmtree(boot, ignore_errors=True); os.makedirs(boot)
untouched=set(open(os.path.join(os.environ.get('PG_WORK','shrink3'),'untouched.txt')).read().split())
for jar in os.listdir(lib):
    if jar.endswith('.jar'):
        src=os.path.join(out,jar)
        shutil.copy(os.path.join(lib,jar) if (jar in untouched or not os.path.exists(src)) else src, os.path.join(boot,jar))
for jar in os.listdir(boot):
    if not jar.endswith('.jar'): continue
    p=os.path.join(boot,jar); z=zipfile.ZipFile(p)
    bad=[n for n in z.namelist() if n.startswith('META-INF/') and n.rsplit('.',1)[-1].upper() in ('SF','RSA','DSA','EC')]
    names=z.namelist()
    dirs=set()
    for n in names:
        parts=n.split('/')[:-1]
        for i in range(1,len(parts)+1): dirs.add('/'.join(parts[:i])+'/')
    missing_dirs=[d for d in dirs if d not in names]
    if bad or missing_dirs:
        z2=zipfile.ZipFile(p+'.tmp','w',zipfile.ZIP_DEFLATED)
        for d in sorted(missing_dirs):
            zi=zipfile.ZipInfo(d); zi.external_attr=0o40775<<16 | 0x10
            z2.writestr(zi,b'')
        for it in z.infolist():
            if it.filename not in bad: z2.writestr(it, z.read(it.filename))
        z2.close(); z.close(); shutil.move(p+'.tmp',p)
o=sum(os.path.getsize(os.path.join(lib,j)) for j in os.listdir(lib) if j.endswith('.jar'))
n=sum(os.path.getsize(os.path.join(boot,j)) for j in os.listdir(boot) if j.endswith('.jar'))
print(f'lib {o/1048576:.1f} -> {n/1048576:.1f} MB save {(o-n)/1048576:.1f} ({(1-n/o)*100:.1f}%)')
