// The dictionary of the program (a file of the program, prepared in advance; the user NEVER sees it as such).
// It only fills the stock of a new shop with ready names (quantity 0, prices 0) and teaches the voice search the words of the trade.
//   sku : the code of the product (category digit + number), the same in every shop   fr / ar : name in French / in Arabic ('' = none)
//   syn : synonyms (what the sellers say), separators - , new line ; "مسمار 5/6/7" = three words   v : version that brought the entry
// The shop's own changes (names, prices, quantities, synonyms, deleted products) are local and are NEVER overwritten by an update:
// an update only ADDS the entries whose v is higher than the version already applied in the shop.
export const DICTIONARY = {
  version: 1,
  entries: [
    { sku: "11", fr: "ciment noir 1kg", ar: "سيما كحلة", syn: "سيما - سيما كحلة", v: 1 },
    { sku: "12", fr: "ciment blanc 1kg", ar: "سيما بيضا", syn: "سيما بيضا", v: 1 },
    { sku: "13", fr: "platre", ar: "جبص", syn: "جبص- جبس - كبس", v: 1 },
    { sku: "14", fr: "enduit 1kg", ar: "", syn: "", v: 1 },
    { sku: "15", fr: "msmar +5", ar: "مسمار +5", syn: "مسمار 5/6/7/8/9/10", v: 1 },
    { sku: "16", fr: "msmar -5", ar: "مسمار -5", syn: "مسمار 4/3/2", v: 1 },
    { sku: "17", fr: "salk", ar: "", syn: "", v: 1 },
    { sku: "18", fr: "terfon 10", ar: "طيرفون العشرة", syn: "طيرفون العشرة", v: 1 },
    { sku: "19", fr: "cheville paq", ar: "باكية شوفي", syn: "باكية شوفي", v: 1 },
    { sku: "110", fr: "les attaches paq", ar: "باكية ليزا طاش", syn: "باكية ليزا طاش", v: 1 },
    { sku: "111", fr: "acide 20+", ar: "الما القاطع 20+", syn: "الما القاطع 23°/24°/26°", v: 1 },
    { sku: "112", fr: "acide 30+", ar: "الما القاطع 30+", syn: "الما القاطع 30°/33°/34°", v: 1 },
    { sku: "113", fr: "duliant 1L", ar: "اطرو دوليا", syn: "اطرو دوليا", v: 1 },
    { sku: "114", fr: "duliant 1/2 L", ar: "نص اطرو دوليا", syn: "نص اطرو دوليا", v: 1 },
    { sku: "115", fr: "white spirit", ar: "ايصانص", syn: "ايصانص", v: 1 },
    { sku: "116", fr: "jupiter", ar: "جوبيتير", syn: "جوبيتير", v: 1 },
    { sku: "117", fr: "terfon 13", ar: "طيرفون ثلطاش", syn: "طيرفون ثلطاش", v: 1 },
    { sku: "118", fr: "vis méch Gt", ar: "فيس ميش كبير", syn: "فيس ميش كبير", v: 1 },
    { sku: "119", fr: "vis méch Pt", ar: "فيس ميش صغير", syn: "فيس ميش صغير", v: 1 },
    { sku: "120", fr: "baguette zalij eco", ar: "باكيط الزليج عادي", syn: "باكيط الزليج عادي", v: 1 },
    { sku: "121", fr: "baguette zalij 1ere", ar: "باكيط الزليج مزيان", syn: "باكيط الزليج مزيان", v: 1 },
    { sku: "122", fr: "tube oval chromé", ar: "جعبة اوفال كرومي", syn: "جعبة اوفال كرومي", v: 1 },
    { sku: "123", fr: "tube oval noir", ar: "جعبة اوفال كحلة", syn: "جعبة اوفال كحلة", v: 1 },
    { sku: "124", fr: "tube rond", ar: "جعبة رقيقة", syn: "جعبة رقيقة- جعبة دالماريو", v: 1 },
    { sku: "125", fr: "face à face", ar: "سيبورا فاص افاص", syn: "سيبورا فاص افاص", v: 1 },
    { sku: "126", fr: "support tube oval", ar: "سيبورا جعبة اوفال", syn: "سيبورا جعبة اوفال", v: 1 },
    { sku: "127", fr: "support tube rond", ar: "سيبورا جعبة رقيقة", syn: "سيبورا جعبة رقيقة- سيبورا جعبة الماريو", v: 1 },
    { sku: "128", fr: "tendeur gaz", ar: "طندور البوطة", syn: "طندور البوطة- طندور الغاز", v: 1 },
    { sku: "129", fr: "roue orange 40", ar: "رويضة ليمونية 40", syn: "رويضة ليمونية 40", v: 1 },
    { sku: "130", fr: "roue orange 50", ar: "رويضة ليمونية 50", syn: "رويضة ليمونية 50", v: 1 },
  ],
};
