/* Hemmet i 3D: huset (ritat i redigeraren på /hem, byggd på blueprint3d, MIT) med lamporna,
   Sonos och Blaupunkt där de står. Lamporna lyser i 3D i sin riktiga färg och ljusstyrka.
   Visas på /hem (datorn) och på Nest Hub (nestapp.html).

   home (GET /api/home): {v: 2, bp: "<blueprint3d-planen>", rooms: {rummets id: {name}}, cam: {pos, target}}
   Enheterna är möbler med metadata.extra:
     {dev: "lamp", refs: [lampans id per ljuspunkt], name}   en armatur kan ha flera lampor (t.ex. en spotlist med tre spottar)
     {dev: "speaker"|"blaupunkt", ref: Sonos-rummet}, {dev: "nesthub"}
   Alla möbler: extra.mats = {materialnamn: "#färg"}, extra.lift = cm över golvet (bordslampa på ett sideboard).

   new Hem3D(el, {big, send(cmd), data() -> {st, rooms, vals}, toast}) ; .setHome(h) ; .update() */
(function(){
"use strict";
const B = window.BP3D, THREE = B && B.THREE, A = "/assets/hem/";
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));

// modellernas mått och ljuspunkter (assets/hem/models.json, görs av vendor/blueprint3d/mk3.mjs)
let MODELS = {};
const modelsReady = fetch(A + "models.json").then(r => r.json()).then(j => { MODELS = j || {}; }).catch(() => {});

// ---- möbler: [namn, fil, typ, skala efter "h"öjd/"w"idd i cm (eller "s" = fast skala), modellens mått i m]
// typ: 1 golv, 2 vägg, 3 i väggen (fönster), 7 i väggen från golvet (dörr), 8 platt på golvet (matta), 9 mot väggen
// k- = Kenney Furniture Kit (CC0), m- = egna modeller
const CATALOG = [
  ["Soffor och fåtöljer", [
    ["Soffa, 3-sits", "m-soffa3", 1, "s", 1], ["Divansoffa", "m-divansoffa", 1, "s", 1], ["Fåtölj, klassisk", "m-fatolj", 1, "s", 1], ["Sittpuff", "m-puff", 1, "s", 1],
    ["Soffa, rak", "k-loungeSofa", 1, "h", 82, .46], ["Lång soffa", "k-loungeSofaLong", 1, "h", 82, .46], ["Hörnsoffa", "k-loungeSofaCorner", 1, "h", 82, .46],
    ["Designsoffa", "k-loungeDesignSofa", 1, "h", 75, .4], ["Hörnsoffa, design", "k-loungeDesignSofaCorner", 1, "h", 75, .4], ["Fåtölj", "k-loungeChair", 1, "h", 82, .46],
    ["Vilfåtölj", "k-loungeChairRelax", 1, "h", 100, .63], ["Designfåtölj", "k-loungeDesignChair", 1, "h", 75, .4], ["Fotpall", "k-loungeSofaOttoman", 1, "h", 42, .23],
    ["Bänk med dyna", "k-benchCushion", 1, "h", 48, .46], ["Låg bänk", "k-benchCushionLow", 1, "h", 42, .2]
  ]],
  ["Bord", [
    ["Soffbord", "k-tableCoffee", 1, "h", 42, .23], ["Soffbord, glas", "k-tableCoffeeGlass", 1, "h", 42, .23], ["Litet soffbord", "k-tableCoffeeSquare", 1, "h", 42, .23],
    ["Litet glasbord", "k-tableCoffeeGlassSquare", 1, "h", 42, .23], ["Sidobord", "k-sideTable", 9, "h", 55, .384], ["Sidobord med lådor", "k-sideTableDrawers", 9, "h", 55, .384],
    ["Matbord", "k-table", 1, "h", 75, .327], ["Matbord med duk", "k-tableCloth", 1, "h", 75, .327], ["Matbord, kryssben", "k-tableCross", 1, "h", 75, .347],
    ["Runt matbord", "k-tableRound", 1, "h", 75, .367], ["Glasbord", "k-tableGlass", 1, "h", 75, .327], ["Skrivbord", "k-desk", 9, "h", 74, .384], ["Hörnskrivbord", "k-deskCorner", 9, "h", 74, .384]
  ]],
  ["Stolar", [
    ["Stol", "k-chair", 1, "h", 88, .47], ["Stol med dyna", "k-chairCushion", 1, "h", 88, .46], ["Modern stol", "k-chairModernCushion", 1, "h", 88, .46],
    ["Stol, ramdesign", "k-chairModernFrameCushion", 1, "h", 88, .46], ["Rundad stol", "k-chairRounded", 1, "h", 88, .455], ["Kontorsstol", "k-chairDesk", 1, "h", 100, .608],
    ["Barstol", "k-stoolBar", 1, "h", 75, .435], ["Barstol, kantig", "k-stoolBarSquare", 1, "h", 75, .405]
  ]],
  ["Förvaring och TV", [
    ["Sideboard", "m-skank", 9, "s", 1], ["Vitrinskåp", "m-vitrin", 9, "s", 1], ["Byrå", "m-byra", 9, "s", 1], ["TV-bänk", "k-cabinetTelevision", 9, "h", 50, .31],
    ["TV-bänk med luckor", "k-cabinetTelevisionDoors", 9, "h", 50, .31], ["Bokhylla", "k-bookcaseOpen", 9, "h", 190, .88], ["Låg bokhylla", "k-bookcaseOpenLow", 9, "h", 85, .4],
    ["Bred bokhylla", "k-bookcaseClosedWide", 9, "h", 180, .79], ["Garderob", "k-bookcaseClosedDoors", 9, "h", 200, .85], ["Skåp", "k-bookcaseClosed", 9, "h", 190, .85],
    ...[[2, 2], [1, 4], [4, 1], [2, 4], [4, 2], [2, 5], [5, 2], [4, 4], [5, 5], [1, 1]].map(([c, r]) => [`Kubhylla (Kallax) ${c}×${r}`, `kallax-${c}x${r}`, 9, "s", 1]),
    ["Vägghylla med böcker", "m-vagghylla", 2, "s", 1], ["TV på väggen", "m-tv-vagg", 2, "s", 1], ["TV på fot", "m-tv-fot", 1, "s", 1],
    ["TV, vintage", "k-televisionVintage", 1, "h", 50, .27], ["Projektor", "m-projektor", 1, "s", 1], ["Projektorduk", "m-duk", 2, "s", 1], ["Radio", "k-radio", 1, "h", 30, .228]
  ]],
  ["Sovrum", [
    ["Dubbelsäng", "k-bedDouble", 1, "w", 160, .956], ["Bred dubbelsäng", "k-bedDouble", 1, "w", 180, .956], ["Enkelsäng", "k-bedSingle", 1, "w", 90, .571],
    ["Våningssäng", "k-bedBunk", 1, "w", 90, .571], ["Nattduksbord", "k-cabinetBedDrawerTable", 9, "h", 55, .263], ["Nattduksbord, låda", "k-cabinetBedDrawer", 9, "h", 55, .263],
    ["Hatthylla", "k-coatRackStanding", 1, "h", 175, .77], ["Klädkrokar", "k-coatRack", 2, "h", 30, .28]
  ]],
  ["Kök", [
    ["Köksskåp", "k-kitchenCabinet", 9, "h", 90, .45], ["Lådskåp", "k-kitchenCabinetDrawer", 9, "h", 90, .45], ["Hörnskåp", "k-kitchenCabinetCornerInner", 9, "h", 90, .45],
    ["Hörnskåp, rundat", "k-kitchenCabinetCornerRound", 9, "h", 90, .45], ["Diskbänk", "k-kitchenSink", 9, "h", 90, .49], ["Spis", "k-kitchenStove", 9, "h", 90, .45],
    ["Spis, glaskeramik", "k-kitchenStoveElectric", 9, "h", 90, .45], ["Kyl/frys", "k-kitchenFridgeLarge", 9, "h", 200, .92], ["Kylskåp", "k-kitchenFridge", 9, "h", 185, .92],
    ["Inbyggd kyl", "k-kitchenFridgeBuiltIn", 9, "h", 200, .869], ["Liten kyl", "k-kitchenFridgeSmall", 9, "h", 85, .6], ["Köksö", "m-kokso", 1, "s", 1],
    ["Överskåp", "k-kitchenCabinetUpper", 2, "h", 70, .39], ["Dubbelt överskåp", "k-kitchenCabinetUpperDouble", 2, "h", 70, .39], ["Lågt överskåp", "k-kitchenCabinetUpperLow", 2, "h", 35, .195],
    ["Köksfläkt", "k-hoodModern", 2, "h", 60, .4], ["Köksfläkt, stor", "k-hoodLarge", 2, "h", 55, .37], ["Köksbar", "k-kitchenBar", 1, "h", 95, .42],
    ["Mikrovågsugn", "k-kitchenMicrowave", 1, "h", 30, .18], ["Kaffebryggare", "k-kitchenCoffeeMachine", 1, "h", 35, .177], ["Brödrost", "k-toaster", 1, "h", 20, .13], ["Mixer", "k-kitchenBlender", 1, "h", 38, .228]
  ]],
  ["Badrum och tvätt", [
    ["Toalett", "k-toilet", 9, "h", 80, .451], ["Toalett, kantig", "k-toiletSquare", 9, "h", 80, .451], ["Handfat", "k-bathroomSink", 9, "h", 90, .56],
    ["Handfat, kantigt", "k-bathroomSinkSquare", 9, "h", 90, .58], ["Badkar", "k-bathtub", 9, "w", 170, 1.19], ["Dusch", "k-shower", 9, "h", 205, 1.094],
    ["Rund dusch", "k-showerRound", 9, "h", 205, 1.094], ["Spegel", "k-bathroomMirror", 2, "h", 70, .435], ["Badrumsskåp", "k-bathroomCabinet", 2, "h", 60, .39],
    ["Kommod", "k-bathroomCabinetDrawer", 9, "h", 85, .472], ["Tvättmaskin", "k-washer", 9, "h", 85, .47], ["Torktumlare", "k-dryer", 9, "h", 85, .47],
    ["Tvätt och tork", "k-washerDryerStacked", 9, "h", 170, .94], ["Papperskorg", "k-trashcan", 1, "h", 45, .428]
  ]],
  ["Värme, växter och dekor", [
    ["Öppen spis", "m-oppenspis", 9, "s", 1], ["Kakelugn", "m-kakelugn", 9, "s", 1], ["Element", "m-element", 9, "s", 1], ["Piano", "m-piano", 9, "s", 1],
    ["Fikus", "m-fikus", 1, "s", 1], ["Monstera", "m-monstera", 1, "s", 1], ["Krukväxt", "k-pottedPlant", 1, "h", 110, .654], ["Liten växt", "k-plantSmall1", 1, "h", 30, .14],
    ["Liten växt 2", "k-plantSmall2", 1, "h", 30, .14], ["Tavla, varm", "m-tavla1", 2, "s", 1], ["Tavla, grön", "m-tavla2", 2, "s", 1], ["Helfigursspegel", "m-spegel", 2, "s", 1],
    ["Gardin", "m-gardin", 2, "s", 1], ["Takfläkt", "k-ceilingFan", 2, "h", 25, .134], ["Böcker", "k-books", 1, "h", 20, .104], ["Kudde", "k-pillow", 1, "h", 40, .222]
  ]],
  ["Mattor", [
    ["Matta", "k-rugRectangle", 8, "w", 200, 1.57], ["Matta, rundade hörn", "k-rugRounded", 8, "w", 200, 1.57], ["Rund matta", "m-matta-rund", 8, "s", 1],
    ["Orientalisk matta", "m-matta-orient", 8, "s", 1], ["Randig matta", "m-matta-rand", 8, "s", 1], ["Kvadratisk matta", "k-rugSquare", 8, "w", 160, .904],
    ["Liten rund matta", "k-rugRound", 8, "w", 120, .92], ["Dörrmatta", "k-rugDoormat", 8, "w", 80, .429]
  ]],
  ["Dörrar och fönster", [
    ["Dörr", "k-doorway", 7, "h", 205, 1.01], ["Dörr, öppen", "k-doorwayOpen", 7, "h", 205, 1.01], ["Ytterdörr", "k-doorwayFront", 7, "h", 205, 1.01],
    ["Fönster", "fonster", 3, "s", 1], ["Brett fönster", "fonster-brett", 3, "s", 1]
  ]]
];
// ---- lampor: [namn, fil, typ, skala..., grupp]. Ljuspunkterna står i models.json (Kenney-lampornas räknas ut)
const LAMPS = {
  // taklampor
  "p-kon": ["Pendel, kon", "p-kon", 1, "s", 1, "Taklampor"], "p-glob": ["Pendel, opalglob", "p-glob", 1, "s", 1, "Taklampor"],
  "p-trumma": ["Pendel, tygtrumma", "p-trumma", 1, "s", 1, "Taklampor"], "p-industri": ["Pendel, industri", "p-industri", 1, "s", 1, "Taklampor"],
  "p-kupa": ["Pendel, kupa", "p-kupa", 1, "s", 1, "Taklampor"], "p-glodlampa": ["Glödlampa i sladd", "p-glodlampa", 1, "s", 1, "Taklampor"],
  "p-kluster": ["Klusterlampa", "p-kluster", 1, "s", 1, "Taklampor"], "p-krona": ["Kristallkrona", "p-krona", 1, "s", 1, "Taklampor"],
  "p-plafond": ["Plafond", "p-plafond", 1, "s", 1, "Taklampor"], "p-takspot": ["Inbyggd spot", "p-takspot", 1, "s", 1, "Taklampor"],
  "spot-1": ["Spotlist, 1 spot", "spotskena-1", 1, "s", 1, "Spotlistor"], "spot-2": ["Spotlist, 2 spottar", "spotskena-2", 1, "s", 1, "Spotlistor"],
  "spot-3": ["Spotlist, 3 spottar", "spotskena-3", 1, "s", 1, "Spotlistor"], "spot-4": ["Spotlist, 4 spottar", "spotskena-4", 1, "s", 1, "Spotlistor"],
  // golvlampor
  "g-bage": ["Båglampa", "g-bage", 1, "s", 1, "Golvlampor"], "g-tripod": ["Golvlampa, tripod", "g-tripod", 1, "s", 1, "Golvlampor"],
  "g-glob": ["Golvlampa, glob", "g-glob", 1, "s", 1, "Golvlampor"], "g-uplight": ["Uplight", "g-uplight", 1, "s", 1, "Golvlampor"],
  "g-klassisk": ["Golvlampa, klassisk", "g-klassisk", 1, "s", 1, "Golvlampor"], "k-lampRoundFloor": ["Golvlampa, rund", "k-lampRoundFloor", 1, "h", 160, .86, "Golvlampor"],
  "k-lampSquareFloor": ["Golvlampa, kantig", "k-lampSquareFloor", 1, "h", 160, .86, "Golvlampor"],
  // bordslampor (ställ dem på en möbel med "Höjd över golvet")
  "b-svamp": ["Bordslampa, svamp", "b-svamp", 1, "s", 1, "Bordslampor"], "b-glob": ["Bordslampa, glob", "b-glob", 1, "s", 1, "Bordslampor"],
  "b-klassisk": ["Bordslampa, klassisk", "b-klassisk", 1, "s", 1, "Bordslampor"], "b-arbetslampa": ["Arbetslampa", "b-arbetslampa", 1, "s", 1, "Bordslampor"],
  "k-lampRoundTable": ["Bordslampa, rund", "k-lampRoundTable", 1, "h", 45, .314, "Bordslampor"], "k-lampSquareTable": ["Bordslampa, kantig", "k-lampSquareTable", 1, "h", 45, .29, "Bordslampor"],
  // vägglampor
  "v-glob": ["Vägglampa, glob", "v-glob", 2, "s", 1, "Vägglampor"], "v-upner": ["Vägglampa, upp/ned", "v-upner", 2, "s", 1, "Vägglampor"],
  "v-arm": ["Vägglampa med arm", "v-arm", 2, "s", 1, "Vägglampor"], "v-tavla": ["Tavelbelysning", "v-tavla", 2, "s", 1, "Vägglampor"],
  "k-lampWall": ["Vägglampa, enkel", "k-lampWall", 2, "h", 22, .093, "Vägglampor"],
  // kubhyllor med en spot i varje fack (koppla de fack som har en lampa)
  ...Object.fromEntries([[2, 2], [1, 4], [4, 1], [2, 4], [4, 2], [2, 5], [5, 2], [4, 4], [5, 5], [1, 1]].map(([c, r]) => [`kallax-${c}x${r}-spot`, [`Kubhylla ${c}×${r} med spottar`, `kallax-${c}x${r}-spot`, 9, "s", 1, "Kubhyllor (Kallax) med spottar"]])),
  // jordglob och ljusskyltar (ofta på ett uttag: välj ljusets färg i redigeraren)
  "b-jordglob": ["Jordglob (70-tal)", "b-jordglob", 1, "s", 1, "Bordslampor"],
  "b-symfonisk": ["Högtalarlampa (Symfonisk)", "b-symfonisk", 1, "s", 1, "Bordslampor"],
  "skylt-rund": ["Ljusskylt, rund (vägg)", "skylt-rund", 2, "s", 1, "Ljusskyltar"], "skylt-rekt": ["Ljusskylt, rektangulär (vägg)", "skylt-rekt", 2, "s", 1, "Ljusskyltar"],
  "skylt-fot": ["Ljusskylt, rund på fot", "skylt-fot", 1, "s", 1, "Ljusskyltar"], "skylt-fot-rekt": ["Ljusskylt, rektangulär på fot", "skylt-fot-rekt", 1, "s", 1, "Ljusskyltar"],
  // list
  "ljuslist": ["Ljuslist (LED)", "ljuslist", 1, "s", 1, "Ljuslister"]
};
// äldre namn (första versionen)
const LAMP_ALIAS = { tak: "p-kon", kupa: "p-kupa", spot: "spot-3", golv: "k-lampRoundFloor", golv2: "k-lampSquareFloor", bord: "k-lampRoundTable", bord2: "k-lampSquareTable", vagg: "k-lampWall", list: "ljuslist",
  taklampa: "p-kon", "taklampa-kupa": "p-kupa", spotlist: "spot-3" };
const SPEAKERS = {
  symfonisk: ["Symfonisk (bokhylla)", "symfonisk", 1, "s", 1], "symfonisk-lampa": ["Symfonisk-lampa (lampa + högtalare)", "b-symfonisk", 1, "s", 1], soundbar: ["Soundbar (Arc)", "soundbar", 9, "s", 1],
  golv: ["Golvhögtalare", "k-speaker", 1, "h", 100, .636], liten: ["Liten högtalare", "k-speakerSmall", 1, "h", 40, .298]
};
const SPECIAL = { blaupunkt: ["Blaupunkt-skåpet", "blaupunkt", 9, "s", 1], nesthub: ["Nest Hub", "nesthub", 1, "s", 1] };
const FLOORS = [
  ["golv-ek", "Ek"], ["golv-ljus", "Ljus ek"], ["golv-vitlaserad", "Vitlaserat"], ["golv-gra-ek", "Grå ek"], ["golv-valnot", "Valnöt"], ["golv-mork", "Mörkt trä"],
  ["golv-bred", "Breda plankor"], ["golv-fiskben", "Fiskben"], ["golv-fiskben-ljus", "Fiskben, ljust"], ["golv-parkett", "Parkett"], ["golv-marmor", "Marmor"],
  ["golv-marmor-svart", "Svart marmor"], ["golv-terrazzo", "Terrazzo"], ["golv-kakel", "Kakel"], ["golv-kakel-stor", "Stora plattor"], ["golv-kakel-svart", "Svart kakel"],
  ["golv-hexagon", "Sexkantigt"], ["golv-schack", "Schackrutigt"], ["golv-klinker", "Klinker"], ["golv-tegel", "Tegel"], ["golv-skiffer", "Skiffer"],
  ["golv-betong", "Betong"], ["golv-mikrocement", "Mikrocement"], ["golv-matta", "Heltäckning grå"], ["golv-matta-beige", "Heltäckning beige"], ["golv-matta-bla", "Heltäckning blå"],
  ["golv-trall", "Trall"], ["golv-gras", "Gräs"]
];
const WALLS = [
  ["vagg-parlspont", "Pärlspont"], ["vagg-parlspont-gron", "Pärlspont grön"], ["vagg-parlspont-bla", "Pärlspont blå"], ["vagg-tegel", "Tegel"], ["vagg-tegel-vit", "Vitt tegel"],
  ["vagg-betong", "Betong"], ["vagg-randig", "Randig tapet"], ["vagg-randig-bla", "Randig blå"], ["vagg-blommig", "Blommig tapet"], ["vagg-blommig-gron", "Blommig grön"],
  ["vagg-kakel", "Kakel"], ["vagg-kakel-gron", "Grönt kakel"], ["vagg-kakel-svart", "Svart kakel"], ["vagg-trapanel", "Träpanel"]
];
const WALL_COLORS = ["#f4f2ec", "#ece4d6", "#e2d3bb", "#cfc8bd", "#9a9790", "#5b5d61", "#2f3033", "#b9c6b0", "#7f9a83", "#3f5a4a", "#b8c8d8", "#6f8aa6", "#2f4a66",
  "#e8c9c0", "#c98f7e", "#b4573e", "#e9d58f", "#c9a24f"];
// standardfärger för Kenney-möblernas tyg (ursprungligen laxrosa)
const DEFAULT_MATS = { carpet: "#8b919b", carpetDarker: "#6c717a" };
const MAT_NAMES = { carpet: "Tyg", carpetDarker: "Tyg, mörkt", carpetWhite: "Tyg, ljust", carpetBlue: "Tyg, blått", wood: "Trä", woodDark: "Mörkt trä", metal: "Metall",
  metalDark: "Mörk metall", metalLight: "Ljus metall", metalMedium: "Metall", glass: "Glas", plant: "Växt", lamp: "Lampskärm", _defaultMat: "Övrigt" };
function scaleOf(e){ return e[3] === "s" ? e[4] : e[4] / (e[5] * 100); }
function lampSpec(sort){ return LAMPS[sort] || LAMPS[LAMP_ALIAS[sort]] || LAMPS["p-kon"]; }
// en armaturs ljuspunkter (cm, i modellens eget läge kring dess mitt, före skalning)
function lampPts(spec){
  const m = MODELS[spec[1]];
  if (m && m.pts && m.pts.length) return m.pts;
  if (spec[1].startsWith("k-lampWall")) return [[0, 0, 8]];
  const h = (spec[5] || 1) * 100; return [[0, h * .32, 0]];
}
function isCells(spec){ return /^kallax/.test(spec[1]); }
// namn på ljuspunkt i en armatur: "Spot 2", eller "Rad 1, fack 2" i en kubhylla
function pointLabel(spec, i, n){ const g = (MODELS[spec[1]] || {}).grid; if (g) return "Rad " + (Math.floor(i / g[0]) + 1) + ", fack " + (i % g[0] + 1); return n > 1 ? "Spot " + (i + 1) : "Lampa"; }
// ljuset i ett fack: en ljuskägla från spotten, en ljusfläck på botten och ett sken på baksidan
// (ritas som eget sken i stället för ljus som läcker ut genom hyllplanen)
let GLOW = null;
function glowTex(){
  if (GLOW) return GLOW;
  const mk = (draw) => { const c = document.createElement("canvas"); c.width = c.height = 128; const g = c.getContext("2d"); draw(g); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; };
  const radial = g => { const r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(.45, "rgba(255,255,255,.55)"); r.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = r; g.fillRect(0, 0, 128, 128); };
  const beam = g => { const r = g.createLinearGradient(0, 0, 0, 128); r.addColorStop(0, "rgba(255,255,255,.9)"); r.addColorStop(1, "rgba(255,255,255,.04)"); g.fillStyle = r; g.fillRect(0, 0, 128, 128); };
  GLOW = { radial: mk(radial), beam: mk(beam) };
  return GLOW;
}
function cellGlow(it, pts, states){
  const C = 33.5, D = 39;
  if (!it._cells || it._cells.length !== pts.length){
    (it._cells || []).forEach(g => it.remove(g));
    const T = glowTex(), add = (map, o) => new THREE.MeshBasicMaterial(Object.assign({ map, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }, o || {}));
    it._cells = pts.map(p => {
      const g = new THREE.Group(); g.position.set(p[0], p[1], p[2]);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 13, C - 4, 20, 1, true), add(T.beam)); beam.position.y = -(C - 4) / 2; g.add(beam);
      const pool = new THREE.Mesh(new THREE.PlaneGeometry(C - 1, D - 3), add(T.radial)); pool.rotation.x = -Math.PI / 2; pool.position.set(0, -(C - 3.5), -p[2]); g.add(pool);
      const back = new THREE.Mesh(new THREE.PlaneGeometry(C - 1, C - 1), add(T.radial)); back.position.set(0, -(C - 3) / 2, -p[2] - (D / 2 - 1.2)); g.add(back);
      // skenet som läcker ut genom framsidan
      const halo = new THREE.Mesh(new THREE.PlaneGeometry(C * 1.9, C * 1.9), add(T.radial)); halo.position.set(0, -(C - 3) / 2, -p[2] + D / 2 + 1.5); g.add(halo);
      g.userData.mats = [beam.material, pool.material, back.material, halo.material]; it.add(g); return g;
    });
  }
  const inv = new THREE.Vector3(1 / (it.scale.x || 1), 1 / (it.scale.y || 1), 1 / (it.scale.z || 1));
  it._cells.forEach((g, i) => {
    const s = states[i]; g.scale.copy(inv); g.visible = !!(s && s.on);
    if (g.visible){ const dim = Math.max(5, s.dim || 100) / 100, [b, f, k, h] = g.userData.mats;
      [b, f, k, h].forEach(m => m.color.set(s.col)); b.opacity = .35 * dim; f.opacity = .9 * dim; k.opacity = .55 * dim; h.opacity = .22 * dim; }
  });
}
function groupOf(spec){ return spec[spec.length - 1]; }
// spotlistor: varje spot ritas för sig och kan riktas (extra.aim = [[vridning°, lutning°], ...])
function canAim(spec){ return /^spotskena-/.test(spec[1]); }
function aimOf(ex, i, n){ const a = ((ex && ex.aim) || [])[i]; return Array.isArray(a) ? [+a[0] || 0, +a[1] || 0] : [0, n > 1 ? 25 : 0]; }
const HEAD_GEO = THREE ? { stem: new THREE.CylinderGeometry(.9, .9, 5, 8), head: new THREE.CylinderGeometry(4, 5, 13, 18), lens: new THREE.CircleGeometry(3.6, 18) } : {};
// lägger spottarna som barn till skenan; vridningen räknas mot skenan och lutningen från rakt ned
function syncHeads(it){
  const ex = it.metadata.extra || {}, spec = lampSpec(ex.sort);
  if (!canAim(spec)){ (it._heads || []).forEach(h => it.remove(h)); it._heads = null; return []; }
  const pts = lampPts(spec), inv = new THREE.Vector3(1 / (it.scale.x || 1), 1 / (it.scale.y || 1), 1 / (it.scale.z || 1));
  if (!it._heads || it._heads.length !== pts.length){
    (it._heads || []).forEach(h => it.remove(h));
    it._heads = pts.map((p, i) => {
      const g = new THREE.Group(), metal = new THREE.MeshPhongMaterial({ color: 0x2b2c30, shininess: 40 }), body = new THREE.MeshPhongMaterial({ color: 0xe6e6e4, shininess: 60 }), lens = new THREE.MeshPhongMaterial({ color: 0xfff6e0 });
      body.name = "Spot" + (i + 1); lens.name = "Ljus" + (i + 1);
      const st = new THREE.Mesh(HEAD_GEO.stem, metal); st.position.y = -2.5; g.add(st);
      const hd = new THREE.Mesh(HEAD_GEO.head, body); hd.position.y = -10; g.add(hd);
      const ln = new THREE.Mesh(HEAD_GEO.lens, lens); ln.rotation.x = Math.PI / 2; ln.position.y = -16.6; g.add(ln);
      g.userData = { lens, body }; it.add(g); return g;
    });
  }
  pts.forEach((p, i) => {
    const g = it._heads[i], [yaw, tilt] = aimOf(ex, i, pts.length);
    g.position.set(p[0], p[1], p[2]); g.scale.copy(inv);
    g.rotation.set(0, 0, 0); g.rotateY(yaw * Math.PI / 180); g.rotateX(-tilt * Math.PI / 180);
  });
  it.updateMatrixWorld(true);
  return it._heads;
}
// spottens läge och riktning i rummet
function headRay(g){ const p = new THREE.Vector3(0, -17, 0), d = new THREE.Vector3(0, -1, 0); g.updateMatrixWorld(true); p.applyMatrix4(g.matrixWorld); d.transformDirection(g.matrixWorld); return { p, d }; }
function fixUrls(bp){ return typeof bp === "string" ? bp.replace(/\/assets\/hem\/spot-(\d)\.glb/g, "/assets/hem/spotskena-$1.glb") : bp; }
// vägghöjd (cm): lägre väggar skymmer mindre. Dörrar och fönster som inte ryms döljs (hålet i väggen blir kvar)
function wallH(h){ const v = +(h && h.wallH); return v >= 30 && v <= 300 ? v : 250; }
function applyWallH(bp, H){
  B.Configuration.setValue(B.configWallHeight, H);
  let ch = false; bp.model.floorplan.getWalls().forEach(w => { if (w.height !== H){ w.height = H; ch = true; } });
  if (ch) bp.model.floorplan.update();
  hideTall(bp, H);
}
function hideTall(bp, H){ bp.model.scene.getItems().forEach(it => { const t = it.metadata.itemType; if (t === 3 || t === 7){ it.hemHidden = it.position.y + it.halfSize.y > H + 2; if (it.hemHidden) it.visible = false; } }); bp.three.needsUpdate(); }
// ljuset ska inte gå genom väggarna: osynliga väggar i full höjd (250 cm) kastar skugga för lamporna,
// också när väggarna visas låga. Skuggorna räknas bara om när ljuset eller huset ändras.
const MAX_SHADOW = 8, REAL_H = 250;
const PROXY_MAT = THREE ? new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }) : null;
function buildProxies(bp, old){
  const sc = bp.model.scene.getScene();
  if (old) sc.remove(old);
  const g = new THREE.Group();
  bp.model.floorplan.getWalls().forEach(w => {
    const x0 = w.getStartX(), z0 = w.getStartY(), x1 = w.getEndX(), z1 = w.getEndY(), len = Math.hypot(x1 - x0, z1 - z0);
    if (len < 1) return;
    const m = new THREE.Mesh(new THREE.BoxGeometry(len + (w.thickness || 12), REAL_H + 40, Math.max(8, w.thickness || 12)), PROXY_MAT);
    m.position.set((x0 + x1) / 2, REAL_H / 2 - 20, (z0 + z1) / 2); m.rotation.y = -Math.atan2(z1 - z0, x1 - x0);
    m.castShadow = true; m.receiveShadow = false; m.renderOrder = -1; g.add(m);
  });
  sc.add(g);
  return g;
}
// Sonos-rummet en sak spelar i: högtalare, Blaupunkt, eller en lampa med inbyggd högtalare (Symfonisk-lampan)
function spkOf(ex){ return !ex ? "" : ex.dev === "speaker" || ex.dev === "blaupunkt" ? ex.ref || "" : ex.dev === "lamp" ? ex.spk || "" : ""; }
function refsOf(ex){ return ex ? (Array.isArray(ex.refs) ? Array.from(ex.refs, x => x == null || x === "" ? "" : String(x)) : ex.ref ? [String(ex.ref)] : []) : []; }

function whiteCol(t){ t = (t == null ? 40 : t) / 100; const a = [255, 186, 104], b = [222, 234, 255];
  return "#" + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, "0")).join(""); }
function pip(x, y, pts){ let inside = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++){ const a = pts[i], b = pts[j];
  if (((a.y > y) !== (b.y > y)) && (x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x)) inside = !inside; } return inside; }
function webgl2(){ try { return !!document.createElement("canvas").getContext("webgl2"); } catch(e){ return false; } }
// enfärgad yta (väggar i valfri färg)
function colorTex(hex){ const c = document.createElement("canvas"); c.width = c.height = 8; const g = c.getContext("2d"); g.fillStyle = hex; g.fillRect(0, 0, 8, 8); return c.toDataURL("image/png"); }
// möbelns färger: extra.mats (materialnamn -> färg), annars standardfärgerna
// ljusets färg för lampor på uttag (som inte själva har färg), per armatur eller standard för modellen
const LAMP_TINT = { "b-jordglob": "#ffc35a" };
function tintOf(ex){ return (ex && ex.tint) || LAMP_TINT[ex && ex.sort] || "#ffd28a"; }
// jordglobens yta: hav och kontinenter i varma toner (ritas en gång)
let EARTH = null;
function earthTex(){
  if (EARTH) return EARTH;
  const W = 512, H = 256, c = document.createElement("canvas"); c.width = W; c.height = H; const g = c.getContext("2d");
  g.fillStyle = "#f3d08a"; g.fillRect(0, 0, W, H);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // ungefärliga kontinenter som klungor av fläckar (lon, lat i grader, storlek)
  const blobs = [[-100, 45, 34], [-75, 60, 26], [-60, -15, 26], [-65, -35, 16], [15, 50, 22], [20, 5, 30], [25, -20, 22], [80, 50, 40], [100, 30, 30], [78, 20, 16], [135, -25, 20], [-40, 72, 14], [140, 38, 6], [45, 25, 14]];
  g.fillStyle = "#b9762f";
  for (const [lon, lat, r] of blobs) for (let k = 0; k < 26; k++){
    const a = rnd() * Math.PI * 2, d = rnd() * r * .8, x = ((lon + 180 + Math.cos(a) * d) / 360) * W, y = ((90 - lat - Math.sin(a) * d * .8) / 180) * H, rr = (r * (.25 + rnd() * .35) / 360) * W;
    g.beginPath(); g.ellipse(((x % W) + W) % W, y, rr, rr * .75, rnd(), 0, Math.PI * 2); g.fill();
  }
  g.strokeStyle = "rgba(120,70,20,.25)"; g.lineWidth = 1;
  for (let i = 1; i < 12; i++){ g.beginPath(); g.moveTo(i * W / 12, 0); g.lineTo(i * W / 12, H); g.stroke(); }
  for (let i = 1; i < 6; i++){ g.beginPath(); g.moveTo(0, i * H / 6); g.lineTo(W, i * H / 6); g.stroke(); }
  EARTH = new THREE.CanvasTexture(c); EARTH.colorSpace = THREE.SRGBColorSpace;
  return EARTH;
}
// ljusskyltens framsida: egen text, ljus på mörk botten (lyser i lampans färg när den är tänd)
const SIGNS = {};
function signTex(text, round){
  const key = (round ? "r:" : "k:") + text;
  if (SIGNS[key]) return SIGNS[key];
  const W = 512, H = round ? 512 : 256, c = document.createElement("canvas"); c.width = W; c.height = H; const g = c.getContext("2d");
  g.fillStyle = "#16171a"; g.fillRect(0, 0, W, H);
  g.strokeStyle = "#f4f1ea"; g.lineWidth = round ? 18 : 12;
  if (round){ g.beginPath(); g.arc(W / 2, H / 2, W / 2 - 30, 0, Math.PI * 2); g.stroke(); } else g.strokeRect(14, 14, W - 28, H - 28);
  const lines = String(text || "").split("\n").slice(0, 3).filter(Boolean);
  if (lines.length){
    g.fillStyle = "#f4f1ea"; g.textAlign = "center"; g.textBaseline = "middle";
    let fs = 200; const maxW = round ? W * .62 : W * .86, maxH = (round ? H * .5 : H * .7) / lines.length;
    for (;; fs -= 4){ g.font = `800 ${fs}px "Segoe UI", Roboto, Arial, sans-serif`; if (fs <= 20 || (lines.every(l => g.measureText(l).width <= maxW) && fs <= maxH)) break; }
    lines.forEach((l, i) => g.fillText(l, W / 2, H / 2 + (i - (lines.length - 1) / 2) * fs * 1.05));
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  if (round){ t.center.set(.5, .5); t.rotation = Math.PI / 2; }        // cylinderns lock har bilden vriden ett kvarts varv
  SIGNS[key] = t; return t;
}
function applyMats(it){
  const ex = it.metadata.extra || {}, want = Object.assign({}, DEFAULT_MATS, ex.mats || {});
  const mats = Array.isArray(it.material) ? it.material : [it.material];
  if (!it._origCols) it._origCols = mats.map(m => m.color ? m.color.getHex() : 0);
  mats.forEach((m, i) => {
    if (!m.color) return;
    if (m.name === "Jordglob"){ m.map = earthTex(); m.emissiveMap = m.map; m.color.set(0xffffff); m.needsUpdate = true; return; }
    if (m.name === "Skylt"){ m.map = signTex(ex.text || "", /rund|skylt-fot$/.test(ex.sort || "")); m.emissiveMap = m.map; m.color.set(0xffffff); m.needsUpdate = true; return; }
    const c = want[m.name]; if (c) m.color.set(c); else m.color.setHex(it._origCols[i]);
  });
}
function matNames(it){ const s = []; (Array.isArray(it.material) ? it.material : [it.material]).forEach(m => { if (m && m.name && !/^Ljus\d*$|^lamp$|^Sladd$|^Skärm$|^Lins$|^Eld$|^Jordglob$|^Skylt$/.test(m.name) && !s.includes(m.name)) s.push(m.name); }); return s; }
const CSS = `
.h3{position:relative;width:100%;height:100%;overflow:hidden}
.h3-gl{position:absolute;inset:0}
.h3-gl canvas{display:block}
.h3-lab{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.h3-l{position:absolute;transform:translate(-50%,-50%);color:#dbe8ff;text-align:center;white-space:nowrap;font-weight:650;font-size:12.5px;letter-spacing:.28em;text-transform:uppercase;line-height:1.3;text-shadow:0 0 8px rgba(120,170,255,.55),0 1px 2px rgba(0,0,0,.9)}
.h3-l small{display:block;font-size:10.5px;font-weight:600;letter-spacing:.12em;color:#8ea3c2;text-transform:none}
.h3-l small.on{color:#ffcf7a}
.h3-big .h3-l{font-size:15px}.h3-big .h3-l small{font-size:13px}
.h3-light .h3-l{color:#1a1d22;text-shadow:0 0 6px #fff,0 0 2px #fff}
.h3-mk{position:absolute;transform:translate(-50%,-50%);width:38px;height:38px;border-radius:50%;background:rgba(14,22,36,.82);border:1.5px solid rgba(140,170,210,.45);display:flex;align-items:center;justify-content:center;pointer-events:auto;cursor:pointer;box-shadow:0 0 0 4px rgba(10,16,28,.35),0 4px 14px rgba(0,0,0,.5);transition:background .25s,box-shadow .25s,border-color .25s}
.h3-mk svg{width:19px;height:19px;stroke:#9fb3cf;fill:none;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
.h3-mk.on{border-color:var(--c);background:radial-gradient(circle,var(--c) 0%,rgba(14,22,36,.9) 80%);box-shadow:0 0 0 4px rgba(10,16,28,.3),0 0 22px var(--c)}
.h3-mk.on svg{stroke:#1a1306}
.h3-mk.play{border-color:#b388ff;box-shadow:0 0 0 4px rgba(10,16,28,.3),0 0 18px #8c5cff}.h3-mk.play svg{stroke:#d9c6ff}
.h3-big .h3-mk{width:52px;height:52px}.h3-big .h3-mk svg{width:26px;height:26px}
.h3-mk.dim{opacity:.5;transform:translate(-50%,-50%) scale(.72)}
.hl-room{margin-bottom:12px}.hl-h{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:2px 2px 6px}
.hl-h b{font:800 11px/1 system-ui,sans-serif;letter-spacing:.18em;text-transform:uppercase;color:#8fa6c8;cursor:pointer}
.hl-h button{font:600 12px system-ui,sans-serif;color:#cfe0f5;background:rgba(120,150,190,.14);border:1px solid rgba(140,170,210,.25);border-radius:999px;padding:5px 12px;cursor:pointer}
.hl-l{display:flex;align-items:center;gap:10px;padding:9px 10px;margin:3px 0;border-radius:12px;background:rgba(120,150,190,.07);border:1px solid rgba(140,170,210,.12);cursor:pointer;user-select:none;-webkit-user-select:none;touch-action:pan-y}
.hl-l i{width:12px;height:12px;border-radius:50%;background:var(--c);flex:none;box-shadow:0 0 0 2px rgba(0,0,0,.25)}
.hl-l.on{background:rgba(255,200,120,.1);border-color:rgba(255,200,120,.3)}.hl-l.on i{box-shadow:0 0 10px var(--c)}
.hl-l span{flex:1;min-width:0;font:500 14px/1.2 system-ui,sans-serif;color:#dfe8f5;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hl-l em{font:600 12px system-ui,sans-serif;font-style:normal;color:#8fa6c8}.hl-m em{max-width:45%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.hl-l.on em{color:#ffd9a0}
.hl-big .hl-l{padding:13px 12px}.hl-big .hl-l span{font-size:17px}.hl-big .hl-h b{font-size:13px}.hl-big .hl-h button{font-size:14px;padding:8px 14px}
.hl-empty{color:#7f93b0;font:14px system-ui,sans-serif;padding:8px}
.h3-lines{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible}
.h3-tabs{position:absolute;left:50%;top:14px;transform:translateX(-50%);display:flex;gap:4px;padding:5px;border-radius:999px;background:rgba(12,20,34,.72);border:1px solid rgba(140,170,210,.22);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);max-width:calc(100% - 24px);overflow-x:auto;scrollbar-width:none;z-index:2}
.h3-tabs button{border:0;background:none;color:#b9c8de;font:inherit;font-size:13.5px;font-weight:600;padding:7px 14px;border-radius:999px;white-space:nowrap;cursor:pointer}
.h3-tabs button.on{background:rgba(240,166,58,.95);color:#1a1204}
.h3-big .h3-tabs{top:8px}.h3-big .h3-tabs button{font-size:18px;padding:10px 18px}
.h3-hint{position:absolute;left:0;right:0;bottom:12px;text-align:center;color:#5f7290;font-size:11px;letter-spacing:.3em;text-transform:uppercase;pointer-events:none}
.h3-n{position:absolute;transform:translate(-50%,-100%);width:24px;height:24px;border-radius:50%;background:#f0a63a;color:#1a1204;font-weight:900;font-size:14px;display:flex;align-items:center;justify-content:center}
.h3-msg{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;color:#a3a6ad;padding:30px;line-height:1.45;font-size:16px}
.h3-big .h3-msg{font-size:20px}
.hp-sheet{position:fixed;inset:0;z-index:70;background:rgba(0,0,0,.55);display:none;align-items:flex-end;justify-content:center}
.hp-sheet.on{display:flex}
.hp-in{width:100%;max-width:720px;max-height:90%;overflow-y:auto;background:#17181b;color:#f2efe8;border-radius:24px 24px 0 0;padding:20px 22px 24px;box-shadow:0 -10px 40px rgba(0,0,0,.4)}
.hp-big .hp-in{max-width:900px;padding:22px 26px 26px}
.hp-in h3{margin:0 0 4px;font-size:22px;display:flex;align-items:center;gap:12px}
.hp-big .hp-in h3{font-size:28px}
.hp-sub{color:#a3a6ad;font-size:14px;margin-bottom:14px}
.hp-big .hp-sub{font-size:18px}
.hp-row{display:flex;gap:10px;margin:10px 0;flex-wrap:wrap}
.hp-b{flex:1;min-width:90px;min-height:48px;border-radius:14px;border:0;background:#25272c;color:#f2efe8;font:inherit;font-size:16px;font-weight:700;cursor:pointer;padding:0 14px}
.hp-big .hp-b{min-height:70px;font-size:21px;border-radius:18px}
.hp-b.on{background:#f0a63a;color:#1a1204}
.hp-l{display:flex;align-items:center;gap:12px;min-height:52px;border-radius:14px;background:#202226;padding:0 14px;margin:8px 0;cursor:pointer}
.hp-big .hp-l{min-height:72px;font-size:21px;border-radius:18px;padding:0 18px}
.hp-l b{flex:1;font-weight:700}
.hp-dot{width:16px;height:16px;border-radius:50%;flex:none;box-shadow:0 0 0 2px rgba(255,255,255,.15)}
.hp-big .hp-dot{width:22px;height:22px}
.hp-sw{width:56px;height:32px;border-radius:16px;background:#3a3d43;position:relative;flex:none;border:0;cursor:pointer}
.hp-sw::after{content:"";position:absolute;top:4px;left:4px;width:24px;height:24px;border-radius:50%;background:#e9e9ec;transition:left .12s}
.hp-sw.on{background:#34c759}.hp-sw.on::after{left:28px}
.hp-big .hp-sw{width:92px;height:52px;border-radius:26px}.hp-big .hp-sw::after{width:42px;height:42px;top:5px;left:5px}.hp-big .hp-sw.on::after{left:45px}
.hp-rng{width:100%;margin:10px 0 4px;-webkit-appearance:none;appearance:none;height:40px;border-radius:12px;background:#25272c;outline:none}
.hp-big .hp-rng{height:64px;border-radius:18px}
.hp-rng::-webkit-slider-thumb{-webkit-appearance:none;width:30px;height:40px;border-radius:10px;background:#f0a63a;cursor:pointer}
.hp-big .hp-rng::-webkit-slider-thumb{width:46px;height:64px;border-radius:16px}
.hp-sws{display:grid;grid-template-columns:repeat(9,1fr);gap:8px;margin:10px 0}
.hp-sws button{aspect-ratio:1;border-radius:12px;border:0;cursor:pointer}
.hp-big .hp-sws{grid-template-columns:repeat(6,1fr);gap:12px}
.hp-np{display:flex;gap:14px;align-items:center;margin:6px 0 4px}
.hp-np img,.hp-np i{width:64px;height:64px;border-radius:12px;object-fit:cover;background:#25272c;flex:none}
.hp-big .hp-np img,.hp-big .hp-np i{width:96px;height:96px}
.hp-np b{display:block;font-size:17px}.hp-np span{color:#a3a6ad;font-size:14px}
.hp-big .hp-np b{font-size:23px}.hp-big .hp-np span{font-size:18px}
.hp-x{margin-left:auto;background:#25272c;border:0;color:#f2efe8;width:40px;height:40px;border-radius:12px;font-size:20px;cursor:pointer}
.hp-big .hp-x{width:56px;height:56px;font-size:26px}
.hp-temp{background:linear-gradient(90deg,#ffba68,#fff1dc,#dfeaff)!important}
.hp-sws button{box-shadow:inset 0 0 0 1px rgba(255,255,255,.12)}
`;
const ICONS = {
  bulb: "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.1 2.2h5c0-.9.4-1.6 1.1-2.2A6 6 0 0 0 12 3z",
  plug: "M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4",
  note: "M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  tv: "M3 6h18v11H3zM8 21h8M12 17v4",
  proj: "M2 8h20v9H2zM15.5 12.5m-2.5 0a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M5 11h4"
};
const SWATCH = ["#ff3b30", "#ff6a00", "#ff9500", "#ffcc00", "#d4e157", "#34c759", "#1abc9c", "#30b0c7", "#5ac8fa", "#007aff", "#3f51b5", "#5856d6", "#af52de", "#e040fb", "#ff2d55", "#ff8fb1", "#ffd1a6", "#ffffff"];
const WHITES = [[0, "Mysigt varmt"], [30, "Varmt"], [60, "Neutralt"], [100, "Kallt"]];
function css(){ if (!document.getElementById("h3-css")){ const s = document.createElement("style"); s.id = "h3-css"; s.textContent = CSS; document.head.appendChild(s); } }

// gemensam inställning för både visningen och redigeraren
function setupConfig(){
  B.Configuration.setValue(B.configDimUnit, B.dimMeter);
  B.Configuration.setValue(B.configWallThickness, 12);
  B.Configuration.setValue(B.configWallHeight, 250);
}
const EMPTY = { floorplan: { corners: {}, walls: [], wallTextures: [], floorTextures: {}, newFloorTextures: {} }, items: [] };

// ---- fastigheten runt lägenheten: tegelhus i genomskinlig röntgenstil ----
// gaveln är ytterväggen med balkongdörren (i vardagsrummet), lägenhetens yttersta hörn till höger på gaveln är husets hörn
const HOUSE = { floor: 3, floors: 4, H: 280, show: true, facing: "O" };
function houseCfg(h){ return Object.assign({}, HOUSE, (h && h.building) || {}); }
function canvasTex(w, h, draw){ const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; if (THREE.SRGBColorSpace) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; }
let _htex = null;
function houseTex(){
  if (_htex) return _htex;
  let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  // rött tegel: 100 × 50 cm per ruta
  const brick = canvasTex(256, 128, (g, w, h) => { g.fillStyle = "#5e4a42"; g.fillRect(0, 0, w, h);
    for (let r = 0; r < 8; r++) for (let i = -1; i < 5; i++){ const x = i * 64 + (r % 2 ? 32 : 0), l = 30 + rnd() * 9;
      g.fillStyle = `hsl(${6 + rnd() * 8},${44 + rnd() * 14}%,${l}%)`; g.fillRect(x + 2, r * 16 + 2, 61, 13); } });
  // mörk stående träpanel: 60 × 100 cm
  const wood = canvasTex(64, 128, (g, w, h) => { for (let i = 0; i < 4; i++){ g.fillStyle = `hsl(25,${12 + rnd() * 6}%,${14 + rnd() * 5}%)`; g.fillRect(i * 16, 0, 16, h); g.fillStyle = "#0d0b0a"; g.fillRect(i * 16, 0, 2, h); } });
  // takpannor: 60 × 40 cm
  const roof = canvasTex(128, 64, (g, w, h) => { g.fillStyle = "#6e2418"; g.fillRect(0, 0, w, h);
    for (let r = 0; r < 4; r++) for (let i = 0; i < 6; i++){ g.fillStyle = `hsl(${7 + rnd() * 5},58%,${32 + rnd() * 8}%)`; g.fillRect(i * 22 + (r % 2 ? 11 : 0) - 11, r * 16, 20, 13); } });
  return (_htex = { brick, wood, roof });
}
function buildHouse(hem){
  const sc = hem.bp.model.scene.getScene();
  if (hem.house){ sc.remove(hem.house.g); hem.house.g.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); hem.house = null; }
  const cfg = houseCfg(hem.home);
  if (!cfg.show || !hem.home || !hem.home.bp) return;
  const fp = hem.bp.model.floorplan, corners = fp.getCorners(), walls = fp.getWalls(), rooms = hem.rooms();
  if (corners.length < 3 || !rooms.length) return;
  const inRoom = (x, z) => rooms.find(r => pip(x, z, r.corners.map(c => ({ x: c.x, y: c.y }))));
  // balkongdörren: en dörr i en yttervägg, helst i vardagsrummet
  let bp; try { bp = JSON.parse(fixUrls(hem.home.bp)); } catch(e){ return; }
  let best = null;
  for (const d of (bp.items || []).filter(i => i.item_type === 7 && /door/i.test(i.model_url || ""))){
    for (const w of walls){
      const sx = w.getStartX(), sz = w.getStartY(), ex = w.getEndX(), ez = w.getEndY(), dx = ex - sx, dz = ez - sz, len = Math.hypot(dx, dz); if (len < 1) continue;
      const t = ((d.xpos - sx) * dx + (d.zpos - sz) * dz) / (len * len), dist = Math.abs((d.xpos - sx) * dz - (d.zpos - sz) * dx) / len;
      if (t < 0 || t > 1 || dist > 25) continue;
      const nx = dz / len, nz = -dx / len, mx = sx + dx * t, mz = sz + dz * t;
      const a = inRoom(mx + nx * 30, mz + nz * 30), b = inRoom(mx - nx * 30, mz - nz * 30);
      if (!!a === !!b) continue;                                    // inte en yttervägg
      const room = a || b, out = a ? [-nx, -nz] : [nx, nz], score = /vardag/i.test(hem.roomName(room)) ? 2 : 1;
      if (!best || score > best.score) best = { score, n: out, x: d.xpos, z: d.zpos };
    }
  }
  if (!best) return;
  const [nx, nz] = best.n, rx = nz, rz = -nx;                       // r = åt höger när man står utanför gaveln och tittar på den
  let rMin = 1e9, rMax = -1e9, nMin = 1e9, nMax = -1e9;
  corners.forEach(c => { const pr = c.x * rx + c.y * rz, pn = c.x * nx + c.y * nz; rMin = Math.min(rMin, pr); rMax = Math.max(rMax, pr); nMin = Math.min(nMin, pn); nMax = Math.max(nMax, pn); });
  rMax += 5; nMax += 5; rMin -= 5; nMin -= 5;
  const H = cfg.H, fl = Math.max(1, Math.min(cfg.floor, cfg.floors)), FL = Math.max(fl, cfg.floors), HB = 140, BD = 140;
  const xd = best.x * rx + best.z * rz - rMax;                      // dörren, räknat från husets högra hörn (negativt)
  const W = cfg.W || Math.max(1400, 2 * (-xd + HB + 35), rMax - rMin + 200), L = cfg.L || Math.max(2400, (nMax - nMin) * 2.6);
  const ax0 = rMin - rMax, az0 = nMin - nMax;                       // lägenhetens utsträckning i husets ram
  const yg = (1 - fl) * H, yT = (FL - fl + 1) * H, pitch = Math.tan(27 * Math.PI / 180), yR = yT + W / 2 * pitch, xc = -W / 2;
  const xR = xd, xL = 2 * xc - xR, pL = Math.min(xL, xR) - HB - 30, pR = Math.max(xL, xR) + HB + 30;
  const T = houseTex(), bk = { lo: {}, hi: {} };
  const Qs = (b, k) => bk[b][k] || (bk[b][k] = { p: [], uv: [] }), Ls = (b, k) => bk[b][k] || (bk[b][k] = { l: [] });
  const bucket = y => y >= H - 1 ? "hi" : "lo";
  const D3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const quad = (q, a, b, c, d, su, sv) => { const lu = D3(a, b) / (su || 100), lv = D3(a, d) / (sv || 100); q.p.push(...a, ...b, ...c, ...a, ...c, ...d); q.uv.push(0, 0, lu, 0, lu, lv, 0, 0, lu, lv, 0, lv); };
  const tri = (q, a, b, c, su, sv) => { q.p.push(...a, ...b, ...c); q.uv.push(a[0] / su, a[1] / sv, b[0] / su, b[1] / sv, c[0] / su, c[1] / sv); };
  const line = (L, a, b) => L.l.push(...a, ...b);
  const box = (b, k, x0, x1, y0, y1, z0, z1) => { const L = Ls(b, k), P = [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]];
    [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]].forEach(([i, j]) => line(L, P[i], P[j])); };
  // fasaden, delad i under/över lägenhetens tak (det ovanför tonas bort när man zoomar in)
  const faces = [
    [[-W, 0], [0, 0]], [[0, 0], [0, -L]], [[0, -L], [-W, -L]], [[-W, -L], [-W, 0]]
  ];
  const cut = [[yg - 40, Math.min(H, yT)], [H, yT]].filter(([a, b]) => b > a);
  for (const [y0, y1] of cut) for (const [[x0, z0], [x1, z1]] of faces) quad(Qs(bucket(y0), "brick"), [x0, y0, z0], [x1, y0, z1], [x1, y1, z1], [x0, y1, z0], 100, 50);
  // träpanelen bakom gavelbalkongerna och trägavlarna under taket
  for (const [y0, y1] of cut) quad(Qs(bucket(y0), "wood"), [pL, y0, 1.5], [pR, y0, 1.5], [pR, y1, 1.5], [pL, y1, 1.5], 60, 100);
  tri(Qs("hi", "wood"), [-W, yT, 1.5], [0, yT, 1.5], [xc, yR, 1.5], 60, 100);
  tri(Qs("hi", "wood"), [0, yT, -L - 1.5], [-W, yT, -L - 1.5], [xc, yR, -L - 1.5], 60, 100);
  // taket
  const oh = 55, ye = yT - oh * pitch, zo = oh;
  quad(Qs("hi", "roof"), [-W - oh, ye, zo], [xc, yR, zo], [xc, yR, -L - zo], [-W - oh, ye, -L - zo], 60, 40);
  quad(Qs("hi", "roof"), [oh, ye, zo], [xc, yR, zo], [xc, yR, -L - zo], [oh, ye, -L - zo], 60, 40);
  const E = Ls("hi", "edge");
  [[[-W - oh, ye, zo], [xc, yR, zo]], [[oh, ye, zo], [xc, yR, zo]], [[-W - oh, ye, -L - zo], [xc, yR, -L - zo]], [[oh, ye, -L - zo], [xc, yR, -L - zo]],
   [[xc, yR, zo], [xc, yR, -L - zo]], [[-W - oh, ye, zo], [-W - oh, ye, -L - zo]], [[oh, ye, zo], [oh, ye, -L - zo]]].forEach(([a, b]) => line(E, a, b));
  // våningskanter och hörn
  for (let k = 1; k <= FL + 1; k++){ const y = (k - fl) * H, L2 = Ls(bucket(y), "edge"); faces.forEach(([[x0, z0], [x1, z1]]) => line(L2, [x0, y, z0], [x1, y, z1])); }
  faces.forEach(([[x0, z0]]) => { line(Ls("lo", "edge"), [x0, yg - 40, z0], [x0, Math.min(H, yT), z0]); if (yT > H) line(Ls("hi", "edge"), [x0, H, z0], [x0, yT, z0]); });
  faces.forEach(([[x0, z0], [x1, z1]]) => line(Ls("lo", "edge"), [x0, yg - 40, z0], [x1, yg - 40, z1]));
  // fönster (vissa tända)
  let s = 11; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const win = (y, pts) => { const lit = rnd() < .3, b = bucket(y); quad(Qs(b, lit ? "lit" : "glass"), ...pts, 100, 100); const L2 = Ls(b, "wedge"); pts.forEach((p, i) => line(L2, p, pts[(i + 1) % 4])); };
  const mine = (k, face, u) => k === fl && ((face === "f" && u >= ax0 - 60) || (face === "r" && u >= az0 - 60));
  for (let k = 1; k <= FL; k++){
    const y0 = (k - fl) * H + 90, y1 = y0 + 140;
    const gx = []; for (let x = -W + 150; x <= pL - 120; x += 300) gx.push(x); for (let x = pR + 120; x <= -150; x += 300) gx.push(x);
    gx.forEach(x => { if (!mine(k, "f", x)) win(y0, [[x - 62, y0, 1.2], [x + 62, y0, 1.2], [x + 62, y1, 1.2], [x - 62, y1, 1.2]]); });
    for (let x = -W + 200; x <= -200; x += 330) win(y0, [[x + 62, y0, -L - 1.2], [x - 62, y0, -L - 1.2], [x - 62, y1, -L - 1.2], [x + 62, y1, -L - 1.2]]);
    for (let z = -190; z >= -L + 190; z -= 380){
      if (!mine(k, "r", z)) win(y0, [[1.2, y0, z + 62], [1.2, y0, z - 62], [1.2, y1, z - 62], [1.2, y1, z + 62]]);
      win(y0, [[-W - 1.2, y0, z - 62], [-W - 1.2, y0, z + 62], [-W - 1.2, y1, z + 62], [-W - 1.2, y1, z - 62]]);
    }
  }
  // din balkong (grannarnas läggs till när vi vet hur de ser ut)
  for (let k = fl; k <= fl; k++) for (const c of [xR]){
    const y = (k - fl) * H, me = k === fl && c === xR, b = bucket(y), sk = me ? "mslab" : "slab", rk = me ? "mrail" : "rail", ek = me ? "medge" : "edge";
    quad(Qs(b, sk), [c - HB, y, 0], [c + HB, y, 0], [c + HB, y, BD], [c - HB, y, BD], 100, 100);
    quad(Qs(b, sk), [c - HB, y - 18, BD], [c + HB, y - 18, BD], [c + HB, y, BD], [c - HB, y, BD], 100, 100);
    quad(Qs(b, rk), [c - HB, y, BD], [c + HB, y, BD], [c + HB, y + 105, BD], [c - HB, y + 105, BD], 60, 100);
    quad(Qs(b, rk), [c - HB, y, 0], [c - HB, y, BD], [c - HB, y + 105, BD], [c - HB, y + 105, 0], 60, 100);
    quad(Qs(b, rk), [c + HB, y, BD], [c + HB, y, 0], [c + HB, y + 105, 0], [c + HB, y + 105, BD], 60, 100);
    box(b, ek, c - HB, c + HB, y - 18, y + 105, 0, BD);
  }
  // din lägenhet: orange ram (syns när man zoomat ut)
  box("lo", "mapt", ax0, 0, 0, H - 2, az0, 0);
  // snittkanten där huset är uppskuret runt lägenheten
  const roofY = x => yR - Math.abs(x - xc) * pitch, ySec = roofY(ax0), CU = Ls("lo", "cut");
  [[[ax0 - 1, 0, az0], [ax0 - 1, 0, 0]], [[ax0 - 1, 0, 0], [ax0 - 1, ySec, 0]], [[ax0 - 1, ySec, 0], [ax0 - 1, ySec, az0]], [[ax0 - 1, ySec, az0], [ax0 - 1, 0, az0]],
   [[ax0, 0, az0 - 1], [0, 0, az0 - 1]], [[0, 0, az0 - 1], [0, yT, az0 - 1]]].forEach(([a, b]) => line(CU, a, b));
  if (ax0 < xc){ line(CU, [0, yT, az0 - 1], [xc, yR, az0 - 1]); line(CU, [xc, yR, az0 - 1], [ax0, ySec, az0 - 1]); } else line(CU, [0, yT, az0 - 1], [ax0, ySec, az0 - 1]);
  for (let k = fl + 1; k <= FL; k++){ const y = (k - fl) * H; line(CU, [ax0 - 1, y, az0], [ax0 - 1, y, 0]); line(CU, [ax0, y, az0 - 1], [0, y, az0 - 1]); }
  // ---- material ----
  const g = new THREE.Group(), mats = [];
  g.matrixAutoUpdate = false;
  g.matrix.makeBasis(new THREE.Vector3(rx, 0, rz), new THREE.Vector3(0, 1, 0), new THREE.Vector3(nx, 0, nz)).setPosition(rMax * rx + nMax * nx, 0, rMax * rz + nMax * nz);
  g.matrixWorldNeedsUpdate = true;
  // allt framför och ovanför lägenheten skärs bort (x > ax0, z > az0, ovanför golvet i husets ram), så att lägenheten alltid syns
  const O = new THREE.Vector3().setFromMatrixPosition(g.matrix), X = new THREE.Vector3(rx, 0, rz), Z = new THREE.Vector3(nx, 0, nz);
  const clip = [new THREE.Plane(X.clone().negate(), O.dot(X) + ax0), new THREE.Plane(Z.clone().negate(), O.dot(Z) + az0), new THREE.Plane(new THREE.Vector3(0, -1, 0), .5)];
  hem.bp.three.renderer.localClippingEnabled = true;
  const M = { brick: [T.brick, 0xffffff, 0, .74], wood: [T.wood, 0xffffff, 0, .85], roof: [T.roof, 0xffffff, 0, .88], glass: [null, 0x1d2c44, 0, .85], lit: [null, 0xffc46a, 0, .95],
    slab: [null, 0x8c919b, 0, .7], rail: [T.wood, 0xffffff, 0, .85], mslab: [null, 0xc9b39a, 0, 1], mrail: [T.wood, 0xffffff, 0, .95],
    edge: [null, 0x9fc0ea, 0, .45, 1], wedge: [null, 0x9fc0ea, 0, .3, 1], cut: [null, 0xbcd6f5, 0, .75, 1], medge: [null, 0xf3a43b, 0, 1, 1], mapt: [null, 0xf3a43b, 0, .9, 1] };
  for (const b of ["lo", "hi"]) for (const [k, q] of Object.entries(bk[b])){
    const [map, color, near, far, isLine] = M[k], geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(isLine ? q.l : q.p, 3));
    if (!isLine) geo.setAttribute("uv", new THREE.Float32BufferAttribute(q.uv, 2));
    const cp = /^(m|cut)/.test(k) ? null : clip;
    const m = isLine ? new THREE.LineBasicMaterial({ color, transparent: true, depthWrite: false, clippingPlanes: cp, clipIntersection: true })
                     : new THREE.MeshBasicMaterial({ map, color, transparent: true, depthWrite: false, side: THREE.DoubleSide, clippingPlanes: cp, clipIntersection: true });
    const o = isLine ? new THREE.LineSegments(geo, m) : new THREE.Mesh(geo, m);
    o.renderOrder = isLine ? 3 : 2; o.raycast = () => {};
    mats.push([m, far]); m.opacity = far; g.add(o);
  }
  sc.add(g);
  const toW = (x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(g.matrix), inv = g.matrix.clone().invert();
  // skymmer huset lägenheten sett från kameran? (då tonas huset ned)
  const solid = (x, y, z) => x > -W && x < 0 && z > -L && z < 0 && y > yg && y < roofY(x) && !(x > ax0 && z > az0 && y > 0);
  const occ = cam => { const c = cam.clone().applyMatrix4(inv); let n = 0;
    for (const [px, pz] of [[ax0 / 2, az0 / 2], [ax0 * .2, az0 * .2], [ax0 * .8, az0 * .8], [ax0 * .2, az0 * .8], [ax0 * .8, az0 * .2]]){
      for (let i = 1; i < 40; i++){ const t = i / 40, x = c.x + (px - c.x) * t, y = c.y + (40 - c.y) * t, z = c.z + (pz - c.z) * t; if (solid(x, y, z)){ n++; break; } } }
    return n >= 2; };
  hem.house = { g, mats, occ, yg, floor: fl, apt: toW(ax0 / 2, H + 30, az0 / 2), center: toW(xc, (yg + yT) / 2, -L / 2), view: toW(xc + W * .8, yT + W * .5, W * 1.1 + L * .3), size: Math.max(W, L) };
  if (hem.grid){ hem.grid.position.copy(hem.house.center); hem.grid.position.y = yg - 41; }
  hem._hop = 1; hem._hck = null;
}
const PH_CACHE = {};
const PH_MAP = [
  [/^(m-soffa3|k-loungeSofa.*|k-loungeDesignSofa.*)$/, "glam-sofa", 0x6d7178],
  [/^(m-fatolj|k-loungeDesignChair.*)$/, "modern_arm_chair_01"], [/^k-loungeChair.*$/, "mid_century_lounge_chair"], [/^m-puff$/, "Ottoman_01"],
  [/^k-tableCoffee.*$/, "modern_coffee_table_01"], [/^(k-cabinetTelevision.*|m-tv-fot)$/, "modern_wooden_cabinet"], [/^k-sideTable.*$/, "side_table_01"],
  [/^(k-pottedPlant|m-fikus)$/, "potted_plant_01"], [/^(m-monstera|k-plantSmall.*)$/, "potted_plant_02"], [/^k-cabinetBed.*$/, "painted_wooden_nightstand"],
];
class Hem3D {
  constructor(el, opt){
    css();
    this.el = el; this.opt = opt || {}; this.ov = {}; this.home = null; this.lights = new Map(); this.sigv = "";
    el.classList.add("h3"); if (this.opt.big) el.classList.add("h3-big");
    this.sheet = document.createElement("div"); this.sheet.className = "hp-sheet" + (this.opt.big ? " hp-big" : "");
    this.sheet.innerHTML = `<div class="hp-in"></div>`;
    this.ev = this.opt.big ? "pointerup" : "click";
    this.sheet.addEventListener(this.ev, e => { if (e.target === this.sheet && Date.now() - (this._openAt || 0) > 450) this.close(); });
    document.body.appendChild(this.sheet);
    if (this.opt.sheetOnly) { this.ok = false; return; }
    if (!B || !webgl2()){ this.ok = false; el.innerHTML = `<div class="h3-msg">Den här skärmen klarar inte 3D-grafiken (WebGL 2).</div>`; return; }
    this.ok = true;
    this.dark = this.opt.theme !== "light";
    el.classList.toggle("h3-light", !this.dark);
    el.innerHTML = `<div class="h3-gl"></div><svg class="h3-lines"></svg><div class="h3-lab"></div><div class="h3-tabs" style="display:none"></div>${this.opt.big ? "" : `<div class="h3-hint">Dra för att vrida · scrolla för att zooma · tryck på en ikon</div>`}<div class="h3-msg" style="display:none"></div>`;
    this.gl = el.querySelector(".h3-gl"); this.lab = el.querySelector(".h3-lab"); this.msg = el.querySelector(".h3-msg"); this.lines = el.querySelector(".h3-lines"); this.tabs = el.querySelector(".h3-tabs");
    this.lab.addEventListener("pointerup", e => { const m = e.target.closest(".h3-mk"); if (m){ e.stopPropagation(); if (m.dataset.mu) this.musicSheet(m.dataset.mu); else this._markTap(m.dataset.i); } });
    this.tabs.addEventListener("click", e => { const b = e.target.closest("button"); if (b) this.flyTo(b.dataset.r || ""); });
    setupConfig();
    this.bp = new B.Blueprint3d({ threeElement: this.gl, widget: true, enableWheelZoom: !this.opt.big, main: { resize: false, spin: false } });
    const sc = this.bp.model.scene.getScene();
    sc.traverse(o => { if (o.isHemisphereLight) this.hemi = o; if (o.isDirectionalLight) this.sun = o; });
    if (this.dark){
      // mörk "röntgen"-stil: mörkblå botten med rutnät, mörka väggar med ljusa överkanter, dämpat dagsljus
      sc.userData.hemTheme = { wall: 0x8892a2, wallEmissive: 0x0e1522, wallEI: .55, filler: 0xa9c2e0, side: 0x2c3646, base: 0x0b111c, floor: 0xb4b0a8 };
      sc.traverse(o => { if (o.isMesh && o.material && o.material.uniforms && o.material.uniforms.topColor) o.visible = false; });
      sc.background = new THREE.Color(0x0b1322);
      const grid = this.grid = new THREE.GridHelper(7000, 140, 0x22344e, 0x15233a); grid.position.y = -2; grid.material.transparent = true; grid.material.opacity = .9; sc.add(grid);
    }
    this.bp.three.controls.maxDistance = 7000;
    if (this.opt.big) this.bp.three.controls.enabled = false;           // Nest Hub: fast vinkel, bara tryck
    this.bp.three.renderer.shadowMap.autoUpdate = false;
    this.bp.model.floorplan.fireOnUpdatedRooms(() => { this.proxies = buildProxies(this.bp, this.proxies); if (this.hus) this._proxiesOff(); this.shadowsDirty(); });
    this.bp.model.scene.itemLoadedCallbacks.add(it => { it.castShadow = false; applyMats(it); this._detail(it); clearTimeout(this._lt); this._lt = setTimeout(() => this.refresh(true), 120); });
    this._wire();
    if (window.ResizeObserver) new ResizeObserver(() => { this.bp.three.updateWindowSize(); this._labels(true); }).observe(el);
    const tick = () => { if (this.hus && this.hus.track && this.hus.track(this.bp.three.camera.position)){ this.bp.three.needsUpdate(); clearTimeout(this._sht); this._sht = setTimeout(() => this.shadowsDirty(), 200); } this._labels(); this._raf = requestAnimationFrame(tick); };
    setInterval(() => { if (this.hus){ this.hus.setTime(new Date()); this.shadowsDirty(); } }, 60000);
    tick();
  }
  // detaljerade möbler (Poly Haven, CC0) läggs i stället för de enkla modellerna, i samma storlek och plats
  _detail(it){
    const stem = ((it.metadata.modelUrl || "").split("/").pop() || "").replace(/\.glb$/, ""), hit = PH_MAP.find(([re]) => re.test(stem));
    if (this.opt.lite) return;   // Nest Hub: enkla modeller
    if (this.hus && window.HemHus && !(it.metadata.extra && it.metadata.extra.dev)) window.HemHus.detailMats(it);
    if (!hit || it._ph) return; it._ph = true; const pid = hit[1], url = /^glam/.test(pid) ? A + pid + ".glb" : `/assets/ph/${pid}/${pid}_1k.gltf`;
    (PH_CACHE[pid] = PH_CACHE[pid] || new Promise((res, rej) => new B.GLTFLoader().load(url, g => res(g.scene), undefined, rej)))
      .then(scene => {
        if (!it.parent) return;
        const src = scene.clone(true), bb = new THREE.Box3().setFromObject(src), sz = bb.getSize(new THREE.Vector3()), c = bb.getCenter(new THREE.Vector3());
        it.geometry.computeBoundingBox(); const ib = it.geometry.boundingBox, isz = ib.getSize(new THREE.Vector3()), ic = ib.getCenter(new THREE.Vector3());
        const wrap = new THREE.Group(); src.position.sub(c); wrap.add(src); wrap.position.copy(ic);
        wrap.scale.set(isz.x / (sz.x || 1), isz.y / (sz.y || 1), isz.z / (sz.z || 1));
        src.traverse(o => { if (o.isMesh){ o.castShadow = o.receiveShadow = true; o.raycast = () => {}; if (hit[2] && o.material && o.material.color){ o.material = o.material.clone(); o.material.color.set(hit[2]); } } });
        it.add(wrap);
        const ms = Array.isArray(it.material) ? it.material : [it.material], hid = ms.map(m => { const q = m.clone(); q.visible = false; return q; });
        it.material = Array.isArray(it.material) ? hid : hid[0];
        this.bp.three.needsUpdate(); this.shadowsDirty();
      }).catch(e => console.warn("detaljmodell", pid, e));
  }
  shadowsDirty(){ if (this.ok){ this.bp.three.renderer.shadowMap.needsUpdate = true; this.bp.three.needsUpdate(); } }
  data(){ const d = (this.opt.data && this.opt.data()) || {}; return { st: d.st || {}, rooms: d.rooms || {}, vals: d.vals || {} }; }
  lamp(id){ return (this.data().st.lamps || []).find(l => String(l.id) === String(id)); }
  lampState(id){
    const st = (this.data().st.states || {})[String(id)] || {}, o = this.ov[id];
    const s = Object.assign({}, st, o && Date.now() < o.until ? o.s : {});
    s.col = s.kind === "color" && s.color ? s.color : whiteCol(s.temp);
    return s;
  }
  speakerNow(ref){ return this.data().rooms[ref] || {}; }
  items(){ return this.ok ? this.bp.model.scene.getItems() : []; }
  rooms(){ return this.ok ? this.bp.model.floorplan.getRooms() : []; }
  roomName(r){ const n = ((this.home && this.home.rooms) || {})[r.getUuid()]; return n && n.name ? n.name : ""; }
  roomOfPoint(x, z){ return this.rooms().find(r => pip(x, z, r.corners.map(c => ({ x: c.x, y: c.y })))); }
  itemsIn(r){ return this.items().filter(it => r && pip(it.position.x, it.position.z, r.corners.map(c => ({ x: c.x, y: c.y })))); }
  lampIdsIn(r){ return [...new Set(this.itemsIn(r).filter(i => i.metadata.extra && i.metadata.extra.dev === "lamp").flatMap(i => refsOf(i.metadata.extra)).filter(id => id && this.lamp(id)))]; }
  async setHome(h){
    if (!this.ok) return;
    await modelsReady;
    this.home = h || {};
    const sig = JSON.stringify([h && h.bp, h && h._rev]);
    if (sig === this._homeSig){ applyWallH(this.bp, wallH(h)); if (this.hus) this._wallHeights(); this.refresh(true); return; }
    this._homeSig = sig;
    for (const L of this.lights.values()) L.lights.forEach(l => { if (!l) return; l.parent && l.parent.remove(l); l.target && l.target.parent && l.target.parent.remove(l.target); });
    this.lights.clear();
    if (!h || h.v !== 2 || !h.bp){ this.bp.model.loadSerialized(JSON.stringify(EMPTY)); this.msg.style.display = ""; this.msg.innerHTML = "Huset är inte ritat ännu.<br>Rita upp det på datorn: öppna /hem och tryck Redigera."; return; }
    this.msg.style.display = "none";
    B.Configuration.setValue(B.configWallHeight, wallH(h));
    const hc = houseCfg(h), want = !!(hc.show && window.HemHus);
    this._husTheme(want);
    try { this.bp.model.loadSerialized(fixUrls(h.bp)); } catch(e){ this.msg.style.display = ""; this.msg.textContent = "Kunde inte läsa planen."; return; }
    if (this.hus){ this.hus.dispose(); this.hus = null; }
    if (want) try {
      this.hus = window.HemHus.build(this, { facade: false, floor: hc.floor, floors: hc.floors || 4, facing: hc.facing || "O", quality: this.opt.lite ? 0 : 1 });
      if (this.hus){ this.hus.setTime(new Date()); this._wallHeights(); this._proxiesOff(); }
    } catch(e){ console.warn("huset", e); this.hus = null; }
    if (this.grid) this.grid.visible = !this.hus;
    setTimeout(() => this.applyCam(), 80);
  }
  // utseendet på väggar och golv: verklig puts och golv när huset visas, annars röntgenstilen
  _husTheme(on){
    const sc = this.bp.model.scene.getScene();
    if (on){ const T = this.opt.lite ? window.HemHus.liteTextures() : window.HemHus.textures(); sc.userData.hemTheme = this.opt.lite ? { wall: 0xf1ede6, wallEmissive: 0x6f6b64, wallEI: .55, filler: 0x24272e, side: 0xc9c1b5, base: 0x1a1a1a, floor: 0xffffff, extTex: T.brick, extColor: 0xffffff } : { pbr: true, wall: 0xf1ede6, wallN: T.plasterN, filler: 0x24272e, side: 0xc9c1b5, base: 0x1a1a1a, floor: 0xffffff, extTex: T.brick, extColor: 0xffffff }; }
    else if (this.dark) sc.userData.hemTheme = { wall: 0x8892a2, wallEmissive: 0x0e1522, wallEI: .55, filler: 0xa9c2e0, side: 0x2c3646, base: 0x0b111c, floor: 0xb4b0a8 };
    else sc.userData.hemTheme = {};
    if (!on){ const r = this.bp.three.renderer; r.toneMapping = THREE.NoToneMapping; sc.environment = null; }
  }
  _proxiesOff(){ const sc = this.bp.model.scene.getScene(); sc.traverse(o => { if (o.isMesh && o.material && o.material.colorWrite === false) o.visible = false; }); }
  // väggarnas höjd med huset: väggarna mot dig ersätts av fasaden, de bortre ytterväggarna är hela, innerväggarna följer inställd höjd
  _wallHeights(){
    const fp = this.bp.model.floorplan, walls = fp.getWalls(), rooms = this.rooms(), low = wallH(this.home), hs = this.hus;
    const segHit = (ox, oz, dx, dz) => walls.some(w => { const ax = w.getStartX(), az = w.getStartY(), ex = w.getEndX() - ax, ez = w.getEndY() - az, den = dx * ez - dz * ex; if (Math.abs(den) < 1e-9) return false;
      const t = ((ax - ox) * ez - (az - oz) * ex) / den, u = ((ax - ox) * dz - (az - oz) * dx) / den; return t > 0 && u >= 0 && u <= 1; });
    const inside = (x, z) => rooms.some(r => pip(x, z, r.corners.map(c => ({ x: c.x, y: c.y })))) || [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dz]) => segHit(x, z, dx, dz));
    let ch = false;
    walls.forEach(w => { const sx = w.getStartX(), sz = w.getStartY(), ex = w.getEndX(), ez = w.getEndY(), len = Math.hypot(ex - sx, ez - sz) || 1, nx = (ez - sz) / len, nz = -(ex - sx) / len, mx = (sx + ex) / 2, mz = (sz + ez) / 2;
      const outer = inside(mx + nx * 30, mz + nz * 30) !== inside(mx - nx * 30, mz - nz * 30), front = outer && hs.isFront(w), h = outer && !front ? 250 : low;
      if (w.hemOuter !== outer || w.hemKeep !== front){ w.hemOuter = outer; w.hemKeep = front; ch = true; }
      if (w.height !== h){ w.height = h; ch = true; } });
    if (ch) fp.update();
    this._hideOnWalls();
  }
  _hideOnWalls(){ this.items().forEach(it => { const t = it.metadata.itemType; if (t === 3 || t === 7){ it.hemHidden = true; it.visible = false; } }); this.bp.three.needsUpdate(); }   // dörrar och fönster syns bara som urtag i väggen
  _husView(){ const size = this.bp.model.floorplan.getSize(), asp = (this.el.clientWidth || 1) / (this.el.clientHeight || 1);
    // smal stående skärm (mobilen): längre bort, så att hela lägenheten får plats på bredden
    const v = this.hus.view(Math.max(size.x, size.z, 500) * 1.7 * (asp < 1 ? Math.pow(1 / Math.max(.45, asp), 1.05) : 1));
    // Nest Hub: rumsflikarna ligger överst, så lägenheten flyttas ned en bit i bilden (samma vinkel)
    if (this.opt.big){ const d = v.target.clone().sub(v.pos), D = d.length(); d.normalize();
      const r = new THREE.Vector3().crossVectors(d, new THREE.Vector3(0, 1, 0)).normalize(), up = new THREE.Vector3().crossVectors(r, d);
      const s = up.multiplyScalar(2 * D * Math.tan((this.bp.three.camera.fov || 45) * Math.PI / 360) * .09); v.target.add(s); v.pos.add(s); }
    return v; }
  // huset tonas fram när man zoomar ut och bort när man är nära lägenheten
  // huset är massivt, men blir genomskinligt när det skymmer lägenheten från kamerans håll
  _houseFade(){
    const hs = this.house; if (!hs) return;
    const t = this.bp.three, cam = t.camera.position, key = cam.x.toFixed(0) + "," + cam.y.toFixed(0) + "," + cam.z.toFixed(0);
    const far = cam.distanceTo(t.controls.target) > 2300; if (far !== this._far){ this._far = far; this._labels(true); }
    if (key !== this._hck){ this._hck = key; this._hto = hs.occ(cam) ? .15 : 1; }
    const want = this._hto == null ? 1 : this._hto; if (Math.abs(want - this._hop) < .01){ if (this._hop !== want){ this._hop = want; } else return; }
    else this._hop += (want - this._hop) * .18;
    const op = this._hop;
    hs.mats.forEach(([m, a]) => { m.opacity = a * op; }); t.needsUpdate();
  }
  applyCam(){
    if (!this.ok) return;
    this._room = ""; this._th = null; this._list(); this._lk = null;
    const c = this.home && this.home.cam, t = this.bp.three;
    if (this.hus){   // fast vinkel snett ovanifrån, lite vridning, zoom
      const v = this._husView(), d = v.pos.distanceTo(v.target);
      Object.assign(t.controls, { hemAz: { c: v.az, r: .17 }, minPolarAngle: .5, maxPolarAngle: 1.15, minDistance: 250, maxDistance: d * 1.5 });
      t.controls.target.copy(v.target); t.camera.position.copy(v.pos); t.controls.update();
    }
    else if (c && c.pos && c.target){ t.camera.position.set(c.pos[0], c.pos[1], c.pos[2]); t.controls.target.set(c.target[0], c.target[1], c.target[2]); t.controls.update(); }
    else {
      const ctr = this.bp.model.floorplan.getCenter(), size = this.bp.model.floorplan.getSize(), d = Math.max(size.x, size.z, 300);
      t.controls.target.set(ctr.x, 0, ctr.z); t.camera.position.set(ctr.x, d * 1.05, ctr.z + d * .62); t.controls.update();
    }
    t.needsUpdate(); this._labels(true);
  }
  // ljuspunkterna i rummet för en armatur
  lampPoints(it){ const spec = lampSpec((it.metadata.extra || {}).sort); it.updateMatrixWorld(true); return lampPts(spec).map(p => it.localToWorld(new THREE.Vector3(p[0], p[1], p[2]))); }
  // ---- ljuset ----
  update(){ this.refresh(false); }
  refresh(force){
    if (!this.ok) return;
    this._list();
    const its = this.items(), d = this.data();
    const sig = JSON.stringify([its.length, its.filter(i => i.metadata.extra && i.metadata.extra.dev === "lamp").map(i => refsOf(i.metadata.extra).map(id => { const s = this.lampState(id); return [s.on, s.col, s.dim]; })),
      its.filter(i => i.metadata.extra && i.metadata.extra.ref && i.metadata.extra.dev !== "lamp").map(i => { const n = this.speakerNow(i.metadata.extra.ref); return [n.playing, n.title]; }), d.vals.screen, d.vals.jalusi, (this.home || {}).rooms]);
    if (!force && sig === this.sigv) return;
    const changed = sig !== this.sigv; this.sigv = sig;
    const sc = this.bp.model.scene.getScene();
    if (this.hus) this._hideOnWalls(); else hideTall(this.bp, wallH(this.home));
    if (this.hus && !this.opt.lite && this._bbn !== its.length){ this._bbn = its.length; this._bb = window.HemHus.baseboards(this, this._bb); }
    let anyOn = false;
    for (const it of its){
      const ex = it.metadata.extra; if (!ex || ex.dev !== "lamp") continue;
      const heads = syncHeads(it), aim = heads.length > 0;
      const pts = aim ? heads.map(g => headRay(g)) : this.lampPoints(it).map(p => ({ p, d: null })), refs = refsOf(ex);
      // kubhyllor med spottar: ljus bara i de fack som har en lampa kopplad
      const cells = isCells(lampSpec(ex.sort)), act = pts.map((_, i) => !cells || !!refs[i]), akey = act.join();
      let L = this.lights.get(it);
      if (!L || L.lights.length !== pts.length || L.aim !== aim || L.akey !== akey){
        if (L) L.lights.forEach(l => { if (!l) return; sc.remove(l); if (l.target) sc.remove(l.target); });
        // spottar: riktat ljus (kägla), facken: kort räckvidd, övriga: ljus åt alla håll
        const lights = pts.map((_, i) => { if (!act[i]) return null;
          const l = aim ? new THREE.SpotLight(0xffffff, 0, 900, .5, .55, 1.2) : cells ? new THREE.PointLight(0xffffff, 0, 130, 1.4) : new THREE.PointLight(0xffffff, 0, 700, 1.25);
          l.userData.cell = cells; sc.add(l); if (aim) sc.add(l.target); return l; });
        const mats = (Array.isArray(it.material) ? it.material : [it.material]).map(m => m.clone());
        it.material = Array.isArray(it.material) ? mats : mats[0];
        L = { lights, mats, aim, akey }; this.lights.set(it, L);
      }
      const states = pts.map((p, i) => { const id = refs[i] || (refs.length === 1 ? refs[0] : ""); if (!id) return { on: false };
        const st = this.lampState(id), L = this.lamp(id);
        if (L && L.outlet) st.col = tintOf(ex);                 // uttag: ljuset har armaturens färg
        return st; });
      pts.forEach((q, i) => {
        const l = L.lights[i], s = states[i], dim = Math.max(5, s.dim || 100) / 100;
        if (!l) return;
        // fackens ljus sitter strax framför hyllan: lyser upp golvet och framsidan utan att lysa in i grannfacken
        if (cells){ const lp = lampPts(lampSpec(ex.sort))[i]; l.position.copy(it.localToWorld(new THREE.Vector3(lp[0], lp[1] - 15, 45))); }
        else l.position.copy(q.p);
        if (aim){ l.target.position.copy(q.p).addScaledVector(q.d, 200); l.target.updateMatrixWorld(); }
        if (s.on){ anyOn = true; l.color.set(s.col); l.intensity = (aim ? 2.2 : cells ? .09 : ex.sort === "ljuslist" || ex.sort === "list" ? .5 : pts.length > 1 ? .55 : 1) * dim * 3200; }
        else l.intensity = 0;
        // spotten lyser i lampans färg
        if (aim && heads[i]){ const m = heads[i].userData.lens; if (s.on){ m.emissive.set(s.col); m.emissiveIntensity = .5 + .5 * dim; } else m.emissive.set(0x000000); }
      });
      if (cells) cellGlow(it, lampPts(lampSpec(ex.sort)), states);
      // lampskärmen/spotten lyser i lampans färg
      L.mats.forEach(m => {
        if (!m.emissive) return;
        const k = /^Ljus(\d+)$/.exec(m.name || ""), s = k ? states[+k[1] - 1] : /^(Ljus|lamp|Jordglob|Skylt)$/.test(m.name) ? states.find(x => x && x.on) : null;
        if (s && s.on){ m.emissive.set(s.col); m.emissiveIntensity = .35 + .4 * Math.max(5, s.dim || 100) / 100; } else m.emissive.set(0x000000);
        if (m.name === "Skylt") m.color.set(s && s.on ? s.col : "#bdbab3");      // skyltens text lyser i sin färg
      });
    }
    for (const [it, L] of this.lights) if (!its.includes(it)){ L.lights.forEach(l => { if (!l) return; sc.remove(l); if (l.target) sc.remove(l.target); }); this.lights.delete(it); }
    // de första lamporna kastar skugga (fast antal, så att inget behöver byggas om när en lampa tänds)
    let ns = 0;
    for (const L of this.lights.values()) L.lights.forEach(l => {
      if (!l) return;
      const want = !this.opt.lite && !l.userData.cell && ns++ < MAX_SHADOW;
      if (l.castShadow !== want){ l.castShadow = want; l.shadow.mapSize.set(512, 512); l.shadow.bias = -0.0008; l.shadow.normalBias = 0; l.shadow.camera.near = 4; l.shadow.camera.far = 900; }
    });
    this.shadowsDirty();
    if (this.hemi) this.hemi.intensity = this.hus ? (this.opt.lite ? .5 : .15) : this.dark ? (anyOn ? .55 : .9) : (anyOn ? 1.0 : 1.6);
    if (this.sun) this.sun.intensity = this.hus ? 0 : this.dark ? .22 : .45;
    this.bp.three.needsUpdate();
    this._labels(true);
    if (changed) this.refreshSheet();
  }
  // ---- namnen på rummen och noter över högtalare som spelar ----
  _labels(force){
    if (!this.ok) return;
    const cam = this.bp.three.camera, key = cam.matrixWorld.elements.map(v => v.toFixed(2)).join() + this.gl.clientWidth + "x" + this.gl.clientHeight;
    if (!force && key === this._lk) return; this._lk = key;
    const t = this.bp.three, out = [];
    // långt ute (hela huset): en etikett för lägenheten i stället för rummen och ikonerna
    if (this.house && this._far){
      const p = t.projectVector(this.house.apt.clone(), true), ids = [...new Set(this.rooms().flatMap(r => this.lampIdsIn(r)))], on = ids.filter(id => this.lampState(id).on).length;
      const sub = "Våning " + this.house.floor + (ids.length ? " · " + (on ? on + " av " + ids.length + " tänd" + (on > 1 ? "a" : "") : "släckt") : "");
      const html = `<div class="h3-l" style="left:${p.x.toFixed(0)}px;top:${p.y.toFixed(0)}px">Hemma<small class="${on ? "on" : ""}">${esc(sub)}</small></div>`;
      this._marks = []; if (this._llh !== ""){ this._llh = ""; this.lines.innerHTML = ""; }
      if (html !== this._lh){ this._lh = html; this.lab.innerHTML = html; }
      this._tabs(); return;
    }
    for (const r of this.rooms()){
      const name = this.roomName(r); if (!name) continue;
      const pts = r.corners; let x = 0, z = 0; pts.forEach(c => { x += c.x; z += c.y; }); x /= pts.length; z /= pts.length;
      const p = t.projectVector(new THREE.Vector3(x, 10, z), true);
      if (p.x < -50 || p.y < -50 || p.x > this.gl.clientWidth + 50 || p.y > this.gl.clientHeight + 50) continue;
      const ids = this.lampIdsIn(r), on = ids.filter(id => this.lampState(id).on).length;
      const music = this.itemsIn(r).map(i => spkOf(i.metadata.extra)).filter(Boolean).map(ref => this.speakerNow(ref)).find(n => n.playing);
      let sub = ids.length ? (on ? on + " av " + ids.length + " tänd" + (on > 1 ? "a" : "") : "släckt") : "";
      if (music) sub = "♪ " + (music.title || "spelar") + (sub ? " · " + sub : "");
      out.push(`<div class="h3-l" style="left:${p.x.toFixed(0)}px;top:${p.y.toFixed(0)}px">${esc(name)}${sub ? `<small class="${on || music ? "on" : ""}">${esc(sub.length > 36 ? sub.slice(0, 35) + "…" : sub)}</small>` : ""}</div>`);
    }
    // ikoner som svävar över enheterna, med en tunn linje ned till enheten
    const lines = [], W = this.gl.clientWidth, Hh = this.gl.clientHeight, lift = this.opt.big ? 55 : 45;
    this._marks = [];
    const curR = this._room && this.rooms().find(r => r.getUuid() === this._room), curP = curR && curR.corners.map(c => ({ x: c.x, y: c.y }));
    // En lampa i två delar (t.ex. en ljuslist under och inuti Blaupunkt-skåpet) får en ikon, och ikoner som
    // skulle hamna på varandra (lampan sitter i samma möbel som skåpet) läggs bredvid varandra i stället.
    const seenRefs = new Set(), placed = [], gap = this.opt.big ? 40 : 32;
    if (curR) this.items().slice().sort((p, q) => ((q.metadata.extra || {}).dev === "blaupunkt") - ((p.metadata.extra || {}).dev === "blaupunkt")).forEach(it => {
      const ex = it.metadata.extra || {}, proj = /\/m-(duk|projektor)\.glb/.test(it.metadata.modelUrl || "");
      if (!proj && !["lamp", "speaker", "blaupunkt"].includes(ex.dev)) return;
      if (!pip(it.position.x, it.position.z, curP)) return;
      if (ex.dev === "lamp"){ const key = refsOf(ex).filter(Boolean).sort().join(","); if (key && seenRefs.has(key)) return; if (key) seenRefs.add(key); }
      const top = it.position.y + (it.halfSize ? it.halfSize.y : 20);
      const a = t.projectVector(new THREE.Vector3(it.position.x, top, it.position.z), true), m = t.projectVector(new THREE.Vector3(it.position.x, top + lift, it.position.z), true);
      if (m.x < -40 || m.y < -40 || m.x > W + 40 || m.y > Hh + 40) return;
      for (let k = 1, x0 = m.x; k < 8 && placed.some(p => Math.abs(p.x - m.x) < gap && Math.abs(p.y - m.y) < gap); k++) m.x = x0 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * gap;
      placed.push({ x: m.x, y: m.y });
      let cls = "", col = "", icon = "bulb";
      if (ex.dev === "lamp"){
        const refs = [...new Set(refsOf(ex).filter(id => this.lamp(id)))], st = refs.map(id => this.lampState(id)), onS = st.find(x => x.on);
        const outlet = refs.length && refs.every(id => (this.lamp(id) || {}).outlet);
        icon = outlet ? "plug" : "bulb";
        if (onS){ cls = "on"; col = outlet ? tintOf(ex) : onS.col; }
      } else if (ex.dev === "speaker"){ icon = "note"; if (ex.ref && this.speakerNow(ex.ref).playing) cls = "play"; }
      else if (ex.dev === "blaupunkt"){ icon = "tv"; const v = this.data().vals; if (v.screen === "on") { cls = "on"; col = "#7fb6ff"; } else if (ex.ref && this.speakerNow(ex.ref).playing) cls = "play"; }
      else { icon = "proj"; }
      if (!cls) cls = "dim";
      const i = this._marks.push(it) - 1;
      if (cls !== "dim") lines.push(`<line x1="${m.x.toFixed(1)}" y1="${m.y.toFixed(1)}" x2="${a.x.toFixed(1)}" y2="${a.y.toFixed(1)}" stroke="${col || (this.dark ? "#7f97b8" : "#5a6472")}" stroke-width="1.3" stroke-opacity=".8"/><circle cx="${a.x.toFixed(1)}" cy="${a.y.toFixed(1)}" r="2.6" fill="${col || (this.dark ? "#9fb3cf" : "#5a6472")}"/>`);
      const dx = ex.dev === "lamp" && ex.spk ? (this.opt.big ? 26 : 21) : 0;     // lampa med inbyggd Sonos-högtalare: lampa + högtalare bredvid varandra
      out.push(`<div class="h3-mk ${cls}" data-i="${i}" style="left:${(m.x - dx).toFixed(0)}px;top:${m.y.toFixed(0)}px${col ? ";--c:" + col : ""}"><svg viewBox="0 0 24 24"><path d="${ICONS[icon]}"/></svg></div>`);
      if (dx){ const pl = this.speakerNow(ex.spk).playing;
        out.push(`<div class="h3-mk ${pl ? "play" : "dim"}" data-mu="${esc(ex.spk)}" style="left:${(m.x + dx).toFixed(0)}px;top:${m.y.toFixed(0)}px"><svg viewBox="0 0 24 24"><path d="${ICONS.note}"/></svg></div>`); }
    });
    const lh = lines.join(""); if (lh !== this._llh){ this._llh = lh; this.lines.innerHTML = lh; }
    const html = out.join(""); if (html !== this._lh){ this._lh = html; this.lab.innerHTML = html; }
    this._tabs();
  }
  // ---- tryck ----
  _wire(){
    const el = this.gl; let down = null;
    // lyssnar i "capture"-läget: 3D-vyns egna kontroller fångar annars upp släppet
    el.addEventListener("pointerdown", e => { down = { x: e.clientX, y: e.clientY }; clearTimeout(this._lpt);
      this._lpt = setTimeout(() => { if (down){ const d0 = down; down = null; this._tap(d0.x, d0.y, true); } }, 550); }, true);
    window.addEventListener("pointermove", e => { if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10){ down = null; clearTimeout(this._lpt); } }, true);
    window.addEventListener("pointerup", e => { clearTimeout(this._lpt); if (down) this._tap(e.clientX, e.clientY, false); down = null; }, true);
    window.addEventListener("pointercancel", () => { clearTimeout(this._lpt); down = null; }, true);
  }
  _tap(cx, cy, long){
    const rc = this.gl.getBoundingClientRect(), t = this.bp.three, mx = cx - rc.left, my = cy - rc.top;
    const ndc = new THREE.Vector2(mx / rc.width * 2 - 1, -my / rc.height * 2 + 1);
    const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, t.camera);
    // närmaste enhet på skärmen (lampornas ljuspunkter, högtalare, Blaupunkt)
    const its = this.items(); let it = null, idx = 0, bd = this.opt.big ? 42 : 28;
    for (const i of its){ const ex = i.metadata.extra || {}, proj = /\/m-(duk|projektor)\.glb/.test(i.metadata.modelUrl || ""); if (!proj && (!ex.dev || ex.dev === "nesthub")) continue;
      const pts = ex.dev === "lamp" ? (i._heads ? i._heads.map(g => headRay(g).p) : this.lampPoints(i)) : [i.position.clone()];
      pts.forEach((p, k) => { const s = t.projectVector(p, true), dd = Math.hypot(s.x - mx, s.y - my); if (dd < bd){ bd = dd; it = i; idx = k; } }); }
    if (!it){ const hit = ray.intersectObjects(its, false)[0]; it = hit && hit.object; idx = 0; }
    let fx, fz; const pt = new THREE.Vector3();
    if (!it && ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), pt)){ fx = pt.x; fz = pt.z; }
    this._act3(it, idx, long, fx, fz);
  }
  _markTap(i){ const it = (this._marks || [])[+i]; if (it) this._act3(it, 0, false); }
  _act3(it, idx, long, fx, fz){
    const ex = it && it.metadata.extra;
    if (ex && ex.dev === "lamp"){
      const refs = [...new Set(refsOf(ex).filter(id => this.lamp(id)))];     // samma drivare i flera fack räknas en gång
      if (!refs.length){ this.toast("Armaturen är inte kopplad till någon lampa"); return; }
      const menu = () => { if (refs.length > 1) this.fixtureSheet(it, idx); else this.lampSheet(refs[0], it); };
      // ett tryck: av/på för hela armaturen · dubbeltryck (eller håll inne): menyn med ljusstyrka och färg
      return this._taps(it, long, () => this.setMany(refs, { on: !refs.some(id => this.lampState(id).on) }), menu);
    }
    if (ex && ex.dev === "speaker" && ex.ref) return this.musicSheet(ex.ref);
    // Blaupunkt och projektorduken/projektorn: ett tryck = välj vad som ska spelas (TV, film, sport), dubbeltryck = skärmens meny
    if (ex && ex.dev === "blaupunkt") return this._taps(it, long, () => this.opt.onScreen ? this.opt.onScreen("bp") : this.bpSheet(it), () => this.bpSheet(it));
    if (it && /\/m-(duk|projektor)\.glb/.test(it.metadata.modelUrl || "")) return this._taps(it, long, () => this.opt.onScreen ? this.opt.onScreen("proj") : this.toast("Projektorn är inte inkopplad ännu"), () => this.opt.onScreen ? this.opt.onScreen("proj") : null);
    let x = fx, z = fz;
    if (it){ x = it.position.x; z = it.position.z; }
    const r = x != null && this.roomOfPoint(x, z);
    if (r) this.roomSheet(r);
  }
  // listan med rum och lampor (Nest Hub till höger, /hem som kort): tryck = av/på, håll = ljusstyrka och färg
  _list(){
    const el = this.opt.listEl; if (!el || !this.ok) return;
    if (!el._wired){ el._wired = true; el.classList.toggle("hl-big", !!this.opt.big); let lp = null, down = null;
      el.addEventListener("pointerdown", e => { const l = e.target.closest(".hl-l[data-id]"); if (!l) return; down = { id: l.dataset.id, x: e.clientX, y: e.clientY }; clearTimeout(lp);
        lp = setTimeout(() => { if (down){ const id = down.id; down = null; this.lampSheet(id); } }, 550); });
      el.addEventListener("pointermove", e => { if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10){ down = null; clearTimeout(lp); } });
      el.addEventListener("pointerup", e => { clearTimeout(lp); if (!down) return; const id = down.id; down = null; this.setLamps({ [id]: { on: !this.lampState(id).on } }); });
      el.addEventListener("pointercancel", () => { clearTimeout(lp); down = null; });
      el.addEventListener("click", e => { const b = e.target.closest("[data-rt]"); if (b){ const r = this.rooms().find(x => x.getUuid() === b.dataset.rt), ids = r ? this.lampIdsIn(r) : []; if (ids.length) this.setMany(ids, { on: !ids.some(id => this.lampState(id).on) }); return; }
        const h = e.target.closest("[data-fly]"); if (h) this.flyTo(h.dataset.fly); const mu = e.target.closest("[data-mu]"); if (mu) this.musicSheet(mu.dataset.mu); });
    }
    const rs = this.rooms().filter(r => this.roomName(r) && (!this._room || r.getUuid() === this._room));
    const html = rs.map(r => { const ids = this.lampIdsIn(r), spk = [...new Set(this.itemsIn(r).map(i => spkOf(i.metadata.extra)).filter(Boolean))]; if (!ids.length && !spk.length) return ""; const anyOn = ids.some(id => this.lampState(id).on);
      return `<div class="hl-room"><div class="hl-h"><b data-fly="${esc(r.getUuid())}">${esc(this.roomName(r))}</b>${ids.length ? `<button data-rt="${esc(r.getUuid())}">${anyOn ? "Släck" : "Tänd"}</button>` : ""}</div>` +
        spk.map(ref => { const nw = this.speakerNow(ref); return `<div class="hl-l hl-m${nw.playing ? " on" : ""}" data-mu="${esc(ref)}" style="--c:${nw.playing ? "#f0a63a" : "#3a4456"}"><i></i><span>♪ ${esc(ref)}</span><em>${esc(nw.playing ? (nw.title || "spelar") : "tyst")}</em></div>`; }).join("") +
        ids.map(id => { const L = this.lamp(id) || {}, st = this.lampState(id);
          return `<div class="hl-l${st.on ? " on" : ""}" data-id="${esc(String(id))}" style="--c:${st.on ? st.col : "#3a4456"}"><i></i><span>${esc(L.name || "Lampa " + id)}</span><em>${st.on ? (st.dim ? Math.round(st.dim) + " %" : "på") : "av"}</em></div>`; }).join("") + `</div>`; }).join("");
    const out = html || `<div class="hl-empty">Inga lampor ${this._room ? "i rummet" : "är kopplade i planen"}</div>`;
    if (out !== this._lsh){ this._lsh = out; el.innerHTML = out; }
  }
  // rumsknapparna överst: "Hela huset" och varje namngivet rum
  _tabs(){
    if (this.opt.tabs === false) return;
    const rs = this.rooms().map(r => [r.getUuid(), this.roomName(r)]).filter(x => x[1]);
    const html = rs.length ? (this.house ? `<button data-r="__hus" class="${this._room === "__hus" ? "on" : ""}">Huset</button>` : "") + `<button data-r="" class="${!this._room ? "on" : ""}">${this.hus ? "Hela lägenheten" : "Hela huset"}</button>` + rs.map(([u, n]) => `<button data-r="${esc(u)}" class="${this._room === u ? "on" : ""}">${esc(n)}</button>`).join("") : "";
    if (html !== this._th){ this._th = html; this.tabs.innerHTML = html; this.tabs.style.display = html ? "" : "none"; const on = this.tabs.querySelector(".on"); if (on){ const t = this.tabs; t.scrollLeft = Math.max(0, on.offsetLeft - (t.clientWidth - on.offsetWidth) / 2); } }
  }
  // kameran glider in till ett rum (eller tillbaka till hela huset)
  flyTo(uuid){
    const t = this.bp.three, cam = t.camera, ctl = t.controls;
    this._room = uuid || ""; this._th = null; this._tabs(); this._list(); this._lk = null;
    let tgt, pos;
    if (!uuid && this.hus){ const v = this._husView(); tgt = v.target; pos = v.pos; }
    else if (!uuid){
      const c = this.home && this.home.cam;
      if (c && c.pos){ tgt = new THREE.Vector3(...c.target); pos = new THREE.Vector3(...c.pos); }
      else { const ctr = this.bp.model.floorplan.getCenter(), size = this.bp.model.floorplan.getSize(), d = Math.max(size.x, size.z, 300); tgt = new THREE.Vector3(ctr.x, 0, ctr.z); pos = new THREE.Vector3(ctr.x, d * 1.05, ctr.z + d * .62); }
    } else {
      const r = this.rooms().find(x => x.getUuid() === uuid); if (!r) return;
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; r.corners.forEach(c => { x0 = Math.min(x0, c.x); x1 = Math.max(x1, c.x); z0 = Math.min(z0, c.y); z1 = Math.max(z1, c.y); });
      tgt = new THREE.Vector3((x0 + x1) / 2, 40, (z0 + z1) / 2);
      const d = Math.max(x1 - x0, z1 - z0, 250) * 1.35 + 120, dir = cam.position.clone().sub(ctl.target); dir.y = 0;
      if (dir.lengthSq() < 1) dir.set(0, 0, 1); dir.normalize();
      pos = tgt.clone().addScaledVector(dir, d * .62); pos.y = d * .95;
    }
    const p0 = cam.position.clone(), t0 = ctl.target.clone(), start = performance.now(), dur = 750;
    const step = now => { const k = Math.min(1, (now - start) / dur), e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      cam.position.lerpVectors(p0, pos, e); ctl.target.lerpVectors(t0, tgt, e); ctl.update(); t.needsUpdate(); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }
  // ett tryck gör "one", dubbeltryck eller håll inne gör "menu"
  _taps(it, long, one, menu){
    const pend = this._pend;
    if (long){ if (pend){ clearTimeout(pend.t); this._pend = null; } return menu(); }
    if (pend && pend.it === it && Date.now() - pend.at < 400){ clearTimeout(pend.t); this._pend = null; return menu(); }
    if (pend){ clearTimeout(pend.t); pend.go(); }
    const go = () => { this._pend = null; one(); };
    this._pend = { it, at: Date.now(), go, t: setTimeout(go, 330) };
  }
  toast(t){ if (this.opt.toast) this.opt.toast(t); }
  send(c){ if (this.opt.send) this.opt.send(c); }
  setLamps(map){
    for (const [id, s] of Object.entries(map)){ const o = this.ov[id]; this.ov[id] = { s: Object.assign({}, o && Date.now() < o.until ? o.s : {}, s), until: Date.now() + 9000 }; }
    this.send("lamps-set:" + JSON.stringify(map));
    this.refresh(true);
  }
  setMany(ids, s){ const m = {}; ids.forEach(id => m[id] = Object.assign({}, s)); this.setLamps(m); }
  // ---- bladen ----
  close(){ this.sheet.classList.remove("on"); this.cur = null; }
  _open(html, cur){ if (!this.sheet.classList.contains("on")) this._openAt = Date.now(); this.cur = cur; const y = this.sheet.firstChild.scrollTop; this.sheet.firstChild.innerHTML = html; this.sheet.firstChild.scrollTop = y; this.sheet.classList.add("on"); this._bind(); }
  refreshSheet(){ if (this.cur && this.sheet.classList.contains("on") && !this._sliding) this.cur(); }
  _bind(){
    const box = this.sheet.firstChild;
    box.querySelectorAll("[data-a]").forEach(b => b.addEventListener(this.ev, e => { e.stopPropagation(); e.preventDefault();
      if (Date.now() - (this._openAt || 0) < 450) return; this._act(b.dataset.a); }));
    box.querySelectorAll("input[data-r]").forEach(r => {
      r.oninput = () => { this._sliding = true; clearTimeout(r._t); r._t = setTimeout(() => this._range(r.dataset.r, +r.value), 140); };
      r.onchange = () => { this._range(r.dataset.r, +r.value); setTimeout(() => { this._sliding = false; }, 600); };
    });
    box.querySelectorAll("input[data-c]").forEach(r => { r.oninput = () => { clearTimeout(r._t); r._t = setTimeout(() => this.setMany(r.dataset.c.split(","), { on: true, kind: "color", color: r.value }), 160); }; });
  }
  _act(a){
    const parts = a.split("|"), op = parts[0];
    if (op === "x") return this.close();
    if (op === "back") return this._back ? this._back() : this.close();
    const ids = (parts[1] || "").split(",").filter(Boolean);
    if (op === "tog"){ const on = !ids.some(id => this.lampState(id).on); this.setMany(ids, { on }); this.refreshSheet(); return; }
    if (op === "on"){ this.setMany(ids, { on: parts[2] === "1" }); this.refreshSheet(); return; }
    if (op === "col"){ const c = parts[2]; this.setMany(ids, c[0] === "#" ? { on: true, kind: "color", color: c } : { on: true, kind: "white", temp: +c }); this.refreshSheet(); return; }
    if (op === "lamp"){ const back = this.cur; this.lampSheet(ids[0], null, back); return; }
    if (op === "so"){ this.send("sonos:" + JSON.stringify({ room: parts[1], action: parts[2], value: null })); return; }
    if (op === "scr"){ this.send("screen-toggle"); this.toast("Blaupunkt-skärmen"); return; }
    if (op === "mu") return this.musicSheet(parts[1]);
  }
  _range(key, v){
    const [op, arg] = key.split("|"), ids = (arg || "").split(",").filter(Boolean);
    if (op === "dim") this.setMany(ids, { on: true, dim: v });
    if (op === "tmp") this.setMany(ids, { on: true, kind: "white", temp: v });
    if (op === "vol") this.send("sonos:" + JSON.stringify({ room: arg, action: "vol", value: v }));
  }
  _hdr(title, sub, back){ return `<h3>${back ? `<button class="hp-x" style="margin:0" data-a="back">‹</button>` : ""}${esc(title)}<button class="hp-x" data-a="x">✕</button></h3>${sub ? `<div class="hp-sub">${esc(sub)}</div>` : ""}`; }
  // reglagen för en eller flera lampor: av/på, ljusstyrka, vitt ljus och färger
  _controls(ids){
    const Ls = ids.map(id => this.lamp(id) || {}), ss = ids.map(id => this.lampState(id)), on = ss.some(s => s.on), key = ids.join(",");
    const dims = ss.filter(s => s.on && s.dim).map(s => s.dim), dim = dims.length ? Math.round(dims.reduce((a, b) => a + b, 0) / dims.length) : 60;
    const anyCol = Ls.some(L => L.color || L.tapo), anyTemp = Ls.some(L => L.temp || L.color || L.tapo), allOutlet = Ls.every(L => L.outlet);
    const tmp = (ss.find(s => s.kind === "white" && s.temp != null) || {}).temp;
    let h = `<div class="hp-row"><button class="hp-b${on ? " on" : ""}" data-a="tog|${esc(key)}">${on ? (ids.length > 1 ? "Tända · tryck för att släcka" : "Tänd · tryck för att släcka") : (ids.length > 1 ? "Släckta · tryck för att tända" : "Släckt · tryck för att tända")}</button></div>`;
    if (allOutlet) return h;
    h += `<div class="hp-sub" style="margin:14px 0 0">Ljusstyrka <b style="color:#f2efe8">${on ? dim + " %" : ""}</b></div><input class="hp-rng" type="range" min="1" max="100" value="${dim}" data-r="dim|${esc(key)}">`;
    if (anyTemp){
      h += `<div class="hp-sub" style="margin:14px 0 0">Vitt ljus</div><input class="hp-rng hp-temp" type="range" min="0" max="100" value="${tmp ?? 40}" data-r="tmp|${esc(key)}">
        <div class="hp-row">${WHITES.map(([t, n]) => `<button class="hp-b" style="background:${whiteCol(t)};color:#1a1204" data-a="col|${esc(key)}|${t}">${n}</button>`).join("")}</div>`;
    }
    if (anyCol){
      h += `<div class="hp-sub" style="margin:14px 0 0">Färg</div><div class="hp-sws">${SWATCH.map(c => `<button style="background:${c}" data-a="col|${esc(key)}|${c}"></button>`).join("")}</div>`;
      if (!this.opt.big) h += `<label class="hp-sub" style="display:flex;align-items:center;gap:10px">Egen färg <input type="color" data-c="${esc(key)}" value="${(ss.find(s => s.kind === "color" && s.color) || {}).color || "#ff8800"}" style="width:60px;height:36px;border:0;background:none"></label>`;
    }
    return h;
  }
  _lampRow(id, label){
    const L = this.lamp(id) || { name: "Lampa" }, s = this.lampState(id);
    return `<div class="hp-l" data-a="lamp|${esc(id)}"><span class="hp-dot" style="background:${s.on ? s.col : "#33363c"}"></span><b>${esc(label || L.name)}</b><span style="color:#a3a6ad">${s.on ? (s.dim ? s.dim + " %" : "tänd") : "släckt"} ›</span><button class="hp-sw${s.on ? " on" : ""}" data-a="tog|${esc(id)}"></button></div>`;
  }
  lampSheet(id, it, back){
    const L = this.lamp(id) || { name: "Lampa" };
    this._back = back || null;
    const spk = it && spkOf(it.metadata.extra);
    this._open(this._hdr(L.name, [it && it.metadata.itemName, L.room].filter(Boolean).join(" · "), !!back) + this._controls([id]) + (spk ? `<div class="hp-sub" style="margin:18px 0 0;font-weight:800;color:#f0a63a">HÖGTALAREN</div>` + this._spkRow(spk) : ""), () => this.lampSheet(id, it, back));
  }
  // en armatur med flera lampor (t.ex. spotlist): alla tillsammans eller var för sig
  fixtureSheet(it, focus){
    const ex = it.metadata.extra, refs = refsOf(ex), ids = [...new Set(refs.filter(id => this.lamp(id)))];
    const n = lampPts(lampSpec(ex.sort)).length, title = ex.name || it.metadata.itemName || "Armatur";
    this._back = null;
    let h = this._hdr(title, `${ids.length} lampor · styr alla tillsammans eller var och en för sig`);
    h += `<div class="hp-sub" style="margin:4px 0 0;font-weight:800;color:#f0a63a">ALLA</div>` + this._controls(ids);
    h += `<div class="hp-sub" style="margin:18px 0 0;font-weight:800;color:#f0a63a">VAR FÖR SIG</div>`;
    const shown = new Set();
    for (let i = 0; i < Math.max(n, refs.length); i++){ const id = refs[i]; if (shown.has(id)) continue; shown.add(id); if (id && this.lamp(id)) h += this._lampRow(id, (n > 1 ? pointLabel(lampSpec(ex.sort), i, n) + " · " : "") + this.lamp(id).name); }
    this._open(h, () => this.fixtureSheet(it, focus));
  }
  _spkRow(ref){ const nw = this.speakerNow(ref);
    return `<div class="hp-l" data-a="mu|${esc(ref)}"><span class="hp-dot" style="background:${nw.playing ? "#f0a63a" : "#33363c"}"></span><b>${esc(ref)}</b><span style="color:#a3a6ad">${esc(nw.playing ? (nw.title || "spelar") : "tyst")} ›</span></div>`; }
  roomSheet(r){
    const ids = this.lampIdsIn(r), inR = this.itemsIn(r);
    const refs = [...new Set(inR.map(i => spkOf(i.metadata.extra)).filter(Boolean))];
    const on = ids.filter(i => this.lampState(i).on).length;
    this._back = null;
    let h = this._hdr(this.roomName(r) || "Rum", ids.length ? `${on} av ${ids.length} lampor tända` : "Inga lampor utplacerade här");
    if (ids.length){
      h += `<div class="hp-sub" style="margin:4px 0 0;font-weight:800;color:#f0a63a">HELA RUMMET</div>` + this._controls(ids);
      h += `<div class="hp-sub" style="margin:18px 0 0;font-weight:800;color:#f0a63a">LAMPORNA</div>` + ids.map(i => this._lampRow(i)).join("");
    }
    refs.forEach(ref => { h += this._spkRow(ref); });
    if (inR.some(i => i.metadata.extra && i.metadata.extra.dev === "blaupunkt")) h += `<div class="hp-row"><button class="hp-b" data-a="scr">Blaupunkt-skärmen på/av</button></div>`;
    this._open(h, () => this.roomSheet(r));
  }
  musicSheet(ref){
    if (this.opt.onMusic){ this.close(); return this.opt.onMusic(ref); }
    const nw = this.speakerNow(ref);
    this._back = null;
    let h = this._hdr(ref, "Sonos");
    h += `<div class="hp-np">${nw.art ? `<img src="${esc(nw.art)}" alt="">` : "<i></i>"}<div><b>${esc(nw.title || (nw.playing ? "Spelar" : "Inget spelas"))}</b><span>${esc(nw.artist || "")}</span></div></div>
      <div class="hp-row"><button class="hp-b" data-a="so|${esc(ref)}|prev">⏮</button><button class="hp-b on" data-a="so|${esc(ref)}|toggle">${nw.playing ? "Pausa" : "Spela"}</button><button class="hp-b" data-a="so|${esc(ref)}|next">⏭</button></div>
      <div class="hp-sub" style="margin:12px 0 0">Volym</div><input class="hp-rng" type="range" min="0" max="100" value="${nw.vol ?? 20}" data-r="vol|${esc(ref)}">`;
    this._open(h, () => this.musicSheet(ref));
  }
  bpSheet(it){
    const v = this.data().vals, ref = it.metadata.extra.ref, nw = ref ? this.speakerNow(ref) : {};
    this._back = null;
    let h = this._hdr("Blaupunkt", `Skärmen ${v.screen === "on" ? "på" : v.screen === "off" ? "av" : "–"} · jalusin ${v.jalusi === "open" ? "öppen" : v.jalusi === "closed" ? "stängd" : "okänd"}`);
    h += `<div class="hp-row"><button class="hp-b${v.screen === "on" ? " on" : ""}" data-a="scr">Skärmen ${v.screen === "on" ? "på · tryck för att släcka" : "av · tryck för att tända"}</button></div>`;
    if (ref) h += `<div class="hp-np">${nw.art ? `<img src="${esc(nw.art)}" alt="">` : "<i></i>"}<div><b>${esc(nw.title || (nw.playing ? "Spelar" : "Inget spelas"))}</b><span>${esc([nw.artist, ref].filter(Boolean).join(" · "))}</span></div></div>
        <div class="hp-row"><button class="hp-b" data-a="so|${esc(ref)}|prev">⏮</button><button class="hp-b on" data-a="so|${esc(ref)}|toggle">${nw.playing ? "Pausa" : "Spela"}</button><button class="hp-b" data-a="so|${esc(ref)}|next">⏭</button></div>
        <input class="hp-rng" type="range" min="0" max="100" value="${nw.vol ?? 20}" data-r="vol|${esc(ref)}">`;
    this._open(h, () => this.bpSheet(it));
  }
}
Object.assign(Hem3D, { tintOf, signTex, isCells, pointLabel, wallH, applyWallH, hideTall, groupOf, canAim, aimOf, syncHeads, fixUrls, CATALOG, LAMPS, LAMP_ALIAS, SPEAKERS, SPECIAL, FLOORS, WALLS, WALL_COLORS, MAT_NAMES, DEFAULT_MATS, scaleOf, lampSpec, lampPts, refsOf,
  setupConfig, EMPTY, webgl2, pip, A, colorTex, applyMats, matNames, modelsReady, models: () => MODELS });
window.Hem3D = Hem3D;
})();
