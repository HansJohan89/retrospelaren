# blueprint3d (ritverktyget i Hemmet)

Källkoden kommer från https://github.com/charmlinn/blueprint3d-modern (MIT, se LICENSE), som bygger
på https://github.com/furnishup/blueprint3d. Ändrat för Hemmet:

- golv- och väggstrukturer hämtas från /assets/hem/ i stället för en extern CDN
- möblernas `extra` (koppling till lampa/Sonos) följer med när planen sparas och läses in
- Blueprint3d tar emot inställningar till 3D-vyn (`main`)
- materialen behåller sina namn (för färgval och lampsken), saker kan lyftas (`extra.lift`)
- ritningen kan zoomas (`zoomAt`), Esc och att stänga ett rum avslutar bara väggen (man fortsätter rita)

Bygga om `assets/hem/bp3d.js`:

    npm i three@0.181.0 animejs@4.3.6 esbuild@0.24.0
    npx esbuild entry.ts --bundle --format=iife --global-name=BP3D --minify --target=es2019 --outfile=../../assets/hem/bp3d.js

`mk.mjs`, `mk2.mjs` och `mk3.mjs` (lampor med ljuspunkter i models.json, fler möbler) gör de egna modellerna (Blaupunkt-skåpet, Nest Hub, Sonos, ljuslist, fönster,
taklampor). Övriga möbler (k-*.glb) är Kenney Furniture Kit, CC0 (assets/hem/KENNEY-LICENSE.txt).
