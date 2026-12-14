import zipfile, os, re
LIB=os.environ.get('PG_LIB','baseline-app/lib')
OUT=os.environ.get('PG_OUT',os.path.join(os.environ.get('PG_WORK','shrink3'),'out'))
JM=os.environ.get('PG_JMODS','/opt/homebrew/opt/openjdk@25/libexec/openjdk.jdk/Contents/Home/jmods')
KEEP_ALL_PKGS = ["org.hibernate.**","org.eclipse.jetty.**","com.fasterxml.jackson.**","tools.jackson.**",
 "org.apache.pdfbox.**","org.apache.fontbox.**","software.amazon.awssdk.**","io.lettuce.**",
 "org.apache.poi.**","org.apache.batik.**","org.mozilla.javascript.**","org.verapdf.**",
 "org.opensaml.**","com.zaxxer.hikari.**","io.netty.**","org.apache.httpcomponents.**",
 "io.swagger.**","org.springdoc.**","com.google.crypto.tink.**","org.apache.commons.logging.**",
 "org.jboss.logging.**","org.telegram.**","com.github.jaiimageio.**",
 "com.twelvemonkeys.imageio.plugins.**","technology.tabula.**","org.apache.xmlbeans.**",
 "software.amazon.eventstream.**","com.github.benmanes.caffeine.**","org.springframework.boot.**","org.springframework.security.**","com.stirling.**","stirling.software.jpdfium.**","ai.onnxruntime.**"]
UNTOUCHED_PATTERNS = ["bcprov","bcpkix","bcutil","onnxruntime","jpdfium","stirling-office-convert","Saxon-HE","swagger-ui","netty-transport-native","spring-boot-4","spring-boot-autoconfigure"]
jars=sorted(j for j in os.listdir(LIB) if j.endswith('.jar'))
services=set(); imports=set(); factories=set()
shrinkable=[]; untouched=[]
for jar in jars:
    z=zipfile.ZipFile(os.path.join(LIB,jar))
    names=z.namelist()
    is_mr=any(n.startswith('META-INF/versions/') for n in names)
    is_signed=any(n.startswith('META-INF/') and n.rsplit('.',1)[-1].upper() in ('SF','RSA','DSA','EC') for n in names if '/' not in n[9:])
    pat=any(p in jar for p in UNTOUCHED_PATTERNS)
    (untouched if (is_mr or is_signed or pat) else shrinkable).append(jar)
    for n in names:
        if n.startswith('META-INF/services/'):
            for line in z.read(n).decode('utf-8','ignore').splitlines():
                line=line.split('#')[0].strip()
                if line: services.add(line)
        if n=='META-INF/spring/org.springframework.boot.autoconfigure.AutoConfiguration.imports':
            for line in z.read(n).decode('utf-8','ignore').splitlines():
                line=line.strip()
                if line: imports.add(line)
        if n=='META-INF/spring.factories':
            txt=z.read(n).decode('utf-8','ignore')
            txt=re.sub(r'\\\r?\n', '', txt)
            for line in txt.splitlines():
                line=line.strip()
                if not line or line.startswith('#') or '=' not in line: continue
                k,v=line.split('=',1)
                for c in v.split(','):
                    c=c.strip()
                    if c and '.' in c: factories.add(c)
print(f'jars={len(jars)} shrinkable={len(shrinkable)} untouched={len(untouched)} services={len(services)} imports={len(imports)} factories={len(factories)}')
open(os.path.join(os.environ.get('PG_WORK','shrink3'),'shrinkable.txt'),'w').write('\n'.join(shrinkable))
open(os.path.join(os.environ.get('PG_WORK','shrink3'),'untouched.txt'),'w').write('\n'.join(untouched))
lines=[]
lines.append('-injars '+os.path.join(os.environ.get('PG_WORK','shrink3'),'own-orig.jar'))
lines.append('-outjars '+OUT+'/app-classes.jar')
for jar in shrinkable:
    lines.append(f'-injars {LIB}/{jar}')
    lines.append(f'-outjars {OUT}/{jar}')
for jm in sorted(os.listdir(JM)):
    if jm.endswith('.jmod'): lines.append(f'-libraryjars {JM}/{jm}')
for jar in untouched:
    lines.append(f'-libraryjars {LIB}/{jar}')
lines += ['-dontoptimize','-dontobfuscate','-dontwarn','-ignorewarnings',
 '-keepattributes RuntimeVisibleAnnotations,RuntimeInvisibleAnnotations,RuntimeVisibleParameterAnnotations,RuntimeInvisibleParameterAnnotations,Signature,Exceptions,InnerClasses,EnclosingMethod,PermittedSubclasses,Deprecated,Record,NestMembers,NestHost']
def nested_variants(c):
    parts=c.replace('$','.').split('.')
    out=set()
    for i in range(1,len(parts)):
        out.add('.'.join(parts[:i+1]) + ''.join('$'+x for x in parts[i+1:]) if i+1<len(parts) else '.'.join(parts))
    out.add(c); out.add('.'.join(parts))
    return sorted(out)
for c in sorted(services|imports|factories):
    for v in nested_variants(c):
        lines.append(f'-keep class {v} {{ *; }}')
for p in KEEP_ALL_PKGS:
    lines.append(f'-keep class {p} {{ *; }}')
lines += [
 '-keep class stirling.** { *; }',
 '-keep class stirling.software.SPDF.SPDFApplication { public static void main(java.lang.String[]); }',
 '-keep @interface * { *; }',
 '-keepclassmembers @interface * { *; }',
 '-keepclassmembers class * { <init>(...); }',
 '-keepclassmembers class * { public void set*(***); }',
 '-keepclassmembers class * { public *** get*(); }',
 '-keepclassmembers class * { public boolean is*(); }',
 '-keep @jakarta.persistence.Entity class * { *; }',
 '-keep @org.springframework.stereotype.Component class * { *; }',
 '-keep @org.springframework.context.annotation.Configuration class * { *; }',
 '-keep @org.springframework.boot.autoconfigure.AutoConfiguration class * { *; }',
 '-keepclasseswithmembernames class * { native <methods>; }',
 '-keepclassmembers class * implements java.io.Serializable { static final long serialVersionUID; private static final java.io.ObjectStreamField[] serialPersistentFields; }',
 '-keepclassmembers enum * { *; }',
 '-keepclassmembers class * { @org.springframework.beans.factory.annotation.Autowired <methods>; }',
 '-keepclassmembers class * { @org.springframework.beans.factory.annotation.Value <fields>; }',
 '-keepclassmembers class * { @org.springframework.context.annotation.Bean <methods>; }',
 '-keepclassmembers class * { static *** *(...); }',
 '-keepclassmembers class * { public <methods>; }',
 '-keepclassmembers class * { public <fields>; }',
]
lines.append('-include '+os.path.join(os.environ.get('PG_WORK','shrink3'),'refkeeps.pro'))
open(os.path.join(os.environ.get('PG_WORK','shrink3'),'partitioned.pro'),'w').write('\n'.join(lines)+'\n')
print('wrote partitioned.pro', len(lines), 'lines')
