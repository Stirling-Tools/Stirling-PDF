% Ghostscript font substitution for the romfs-trimmed build: Base14 families
% resolve to the metric-compatible Liberation faces shipped in the image;
% Symbol/ZapfDingbats stay in romfs. Referenced via
% GS_OPTIONS=-sFONTMAP=<this file> (fontconfig aliases cannot substitute for
% GS's Fontmap path, and a LIBPATH-only Fontmap never reaches PDF findfont).
/Helvetica (/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf) ;
/Helvetica-Bold (/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf) ;
/Helvetica-Oblique (/usr/share/fonts/truetype/liberation/LiberationSans-Italic.ttf) ;
/Helvetica-BoldOblique (/usr/share/fonts/truetype/liberation/LiberationSans-BoldItalic.ttf) ;
/Times-Roman (/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf) ;
/Times-Bold (/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf) ;
/Times-Italic (/usr/share/fonts/truetype/liberation/LiberationSerif-Italic.ttf) ;
/Times-BoldItalic (/usr/share/fonts/truetype/liberation/LiberationSerif-BoldItalic.ttf) ;
/Courier (/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf) ;
/Courier-Bold (/usr/share/fonts/truetype/liberation/LiberationMono-Bold.ttf) ;
/Courier-Oblique (/usr/share/fonts/truetype/liberation/LiberationMono-Italic.ttf) ;
/Courier-BoldOblique (/usr/share/fonts/truetype/liberation/LiberationMono-BoldItalic.ttf) ;
/Arial (/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf) ;
/Arial-Bold (/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf) ;
/Arial-Italic (/usr/share/fonts/truetype/liberation/LiberationSans-Italic.ttf) ;
/Arial-BoldItalic (/usr/share/fonts/truetype/liberation/LiberationSans-BoldItalic.ttf) ;
/ArialMT (/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf) ;
/Arial-BoldMT (/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf) ;
/Arial-ItalicMT (/usr/share/fonts/truetype/liberation/LiberationSans-Italic.ttf) ;
/TimesNewRomanPSMT (/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf) ;
/TimesNewRomanPS-BoldMT (/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf) ;
/TimesNewRomanPS-ItalicMT (/usr/share/fonts/truetype/liberation/LiberationSerif-Italic.ttf) ;
/TimesNewRomanPS-BoldItalicMT (/usr/share/fonts/truetype/liberation/LiberationSerif-BoldItalic.ttf) ;
/CourierNewPSMT (/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf) ;
/CourierNewPS-BoldMT (/usr/share/fonts/truetype/liberation/LiberationMono-Bold.ttf) ;
/CourierNewPS-ItalicMT (/usr/share/fonts/truetype/liberation/LiberationMono-Italic.ttf) ;
/CourierNewPS-BoldItalicMT (/usr/share/fonts/truetype/liberation/LiberationMono-BoldItalic.ttf) ;
/Symbol (%rom%Resource/Font/StandardSymbolsPS) ;
/ZapfDingbats (%rom%Resource/Font/D050000L) ;
