import test from 'node:test';
import assert from 'node:assert/strict';
import { createEngine, createMemoryStore, createAuth } from './index.js';
import { splitSynonyms, parseSpoken, matchVoice } from './voice-match.js';

// the dictionary table of the shop (name in the stock | what the sellers say)
const TABLE = `ciment noir 1kg\tسيما - سيما كحلة
ciment blanc 1kg\tسيما بيضا
platre\tجبص- جبس - كبس
enduit 1kg\t
msmar +5\tمسمار 5/6/7/8/9/10
msmar -5\tمسمار 4/3/2
salk\t
terfon 10\tطيرفون العشرة
cheville paq\tباكية شوفي
acide 20+\tالما القاطع 23°/24°/26°
acide 30+\tالما القاطع 30°/33°/34°
duliant 1L\tاطرو دوليا
duliant 1/2 L\tنص اطرو دوليا
jupiter\tجوبيتير
terfon 13\tطيرفون ثلطاش
vis méch Gt\tفيس ميش كبير
vis méch Pt\tفيس ميش صغير
tube rond\tجعبة رقيقة- جعبة دالماريو
tube oval noir\tجعبة اوفال كحلة
tendeur gaz\tطندور البوطة- طندور الغاز
roue orange 40\tرويضة ليمونية 40
roue orange 50\tرويضة ليمونية 50`;

async function shop() {
  let t = Date.UTC(2026, 11, 1, 10, 0, 0);
  const now = () => new Date((t += 1000));
  const store = createMemoryStore(), auth = createAuth({ store, now });
  const ownerS = await auth.setupOwner({ name: 'Owner', code: '1234' });
  const eng = createEngine({ store, session: ownerS, now });
  await eng.settings.init();
  for (const line of TABLE.split('\n')) await eng.products.create({ name: line.split('\t')[0], cat: '1' });
  const rows = TABLE.split('\n').map((l) => { const c = l.split('\t'); return { name: c[0], synonyms: c[1] || '' }; });
  return { eng, rows, store, auth, now };
}
const first = async (eng, heard) => { const r = await eng.products.voice([{ t: heard, c: 0.8 }]); return { name: r.items[0]?.product.name, qty: r.qty, confident: r.confident }; };

test('synonyms: separators and number lists', () => {
  assert.deepEqual(splitSynonyms('جبص- جبس - كبس'), ['جبص', 'جبس', 'كبس']);
  assert.deepEqual(splitSynonyms('مسمار 5/6/7'), ['مسمار 5', 'مسمار 6', 'مسمار 7']);
  assert.deepEqual(splitSynonyms('الما القاطع 23°/24°/26°'), ['الما القاطع 23', 'الما القاطع 24', 'الما القاطع 26']);
  assert.deepEqual(splitSynonyms('نص لتر 1/2'), ['نص لتر 1/2']);                        // a fraction stays
  assert.deepEqual(splitSynonyms('سيما\nسيما, سيما'), ['سيما']);                         // duplicates once
  assert.deepEqual(splitSynonyms(''), []);
});

test('spoken order: quantity first, unit ignored, plural and fillers', () => {
  assert.deepEqual(parseSpoken('10 كيلو سيما'), { qty: '10', rest: 'سيما' });
  assert.deepEqual(parseSpoken('5 شوفيات 10'), { qty: '5', rest: 'شوفيات 10' });
  assert.deepEqual(parseSpoken('10 فيسات 6x40'), { qty: '10', rest: 'فيسات 6x40' });
  assert.deepEqual(parseSpoken('2 متر جعبة'), { qty: '2', rest: 'جعبة' });
  assert.deepEqual(parseSpoken('نص كيلو سيما'), { qty: '0.5', rest: 'سيما' });
  assert.deepEqual(parseSpoken('عطيني 3 لتر دوليا'), { qty: null, rest: '3 لتر دوليا' });   // a filler first: the number is then part of the phrase
  assert.deepEqual(parseSpoken('Disk pt 115'), { qty: null, rest: 'Disk pt 115' });
  assert.deepEqual(parseSpoken('نص اطرو دوليا'), { qty: null, rest: 'نص اطرو دوليا' });     // نص here is a word of the name
});

test('dictionary: the pasted table is learned (names missing from the stock are reported)', async () => {
  const { eng, rows } = await shop();
  const r = await eng.products.importSynonyms([...rows, { name: 'unknown thing', synonyms: 'xx yy' }]);
  assert.equal(r.missing[0], 'unknown thing');
  assert.equal(r.products, 20);                                   // 22 rows, 2 of them without words (enduit, salk)
  const again = await eng.products.importSynonyms(rows);
  assert.equal(again.words, 0);                                   // nothing added twice
});

test('dictionary: what the seller says finds the product (exact synonym = chosen at once)', async () => {
  const { eng, rows } = await shop();
  await eng.products.importSynonyms(rows);
  assert.deepEqual(await first(eng, 'جبص'), { name: 'platre', qty: null, confident: true });
  assert.equal((await first(eng, 'كبس')).name, 'platre');
  assert.deepEqual(await first(eng, '10 كيلو سيما'), { name: 'ciment noir 1kg', qty: '10', confident: true });
  assert.equal((await first(eng, 'سيما بيضا')).name, 'ciment blanc 1kg');
  assert.deepEqual(await first(eng, '5 مسمار 7'), { name: 'msmar +5', qty: '5', confident: true });
  assert.equal((await first(eng, 'مسمار 3')).name, 'msmar -5');
  assert.equal((await first(eng, 'طيرفون العشرة')).name, 'terfon 10');
  assert.equal((await first(eng, 'طيرفون 10')).name, 'terfon 10');             // the spoken number word and the digits are the same
  assert.equal((await first(eng, 'طيرفون ثلطاش')).name, 'terfon 13');
  assert.equal((await first(eng, 'الما القاطع 24')).name, 'acide 20+');
  assert.equal((await first(eng, 'الما القاطع 33')).name, 'acide 30+');
  assert.equal((await first(eng, 'نص اطرو دوليا')).name, 'duliant 1/2 L');
  assert.equal((await first(eng, 'اطرو دوليا')).name, 'duliant 1L');
  assert.equal((await first(eng, 'رويضة ليمونية 50')).name, 'roue orange 50');
  assert.equal((await first(eng, '2 جوبيتير')).name, 'jupiter');
  assert.equal((await first(eng, 'جعبة اوفال كحلة')).name, 'tube oval noir');
});

test('dictionary: plural and article are the same word (فيسات = فيس)', async () => {
  const { eng, rows } = await shop();
  await eng.products.importSynonyms(rows);
  const r = await eng.products.voice([{ t: '10 فيسات ميش كبير', c: 0.8 }]);
  assert.equal(r.qty, '10');
  assert.equal(r.items[0].product.name, 'vis méch Gt');
});

test('dictionary: several products with the same word -> the seller chooses', async () => {
  const { eng } = await shop();
  const a = await eng.products.byName('terfon 10'), b = await eng.products.byName('terfon 13');
  await eng.products.setSynonyms(a.id, 'طيرفون'); await eng.products.setSynonyms(b.id, 'طيرفون');
  const r = await eng.products.voice([{ t: 'طيرفون', c: 0.8 }]);
  assert.equal(r.confident, false);
  assert.equal(r.items.length >= 2, true);
});

test('dictionary: an employee adds words by himself; typed search finds synonyms; a deleted product is not found', async () => {
  const { eng, store, auth, now } = await shop();
  await auth.addEmployee((await auth.login('1234')), { name: 'Emp', code: '5678' });
  const emp = createEngine({ store, session: await auth.login('5678'), now });
  const plat = await eng.products.byName('platre');
  await emp.products.setSynonyms(plat.id, 'جبص - جبس');                       // the employee teaches the program
  assert.deepEqual(await eng.products.synonyms(plat.id), ['platre', 'جبص', 'جبس']);          // the name is the first synonym
  await assert.rejects(emp.products.importSynonyms([{ name: 'platre', synonyms: 'x1' }]), (e) => e.code === 'PERMISSION_DENIED');   // pasting a whole table = owner job
  assert.equal((await eng.products.search('جبس'))[0].name, 'platre');
  await eng.products.setSynonyms(plat.id, 'platre - كبص');                      // the name is first and never doubled
  assert.deepEqual(await eng.products.synonyms(plat.id), ['platre', 'كبص']);
  await eng.products.remove(plat.id);
  assert.equal((await eng.products.voice([{ t: 'كبص', c: 0.8 }])).items.length, 0);
  await eng.products.restore(plat.id);
  assert.equal((await first(eng, 'كبص')).name, 'platre');
});

// ---------- the dictionary of the program fills the stock ----------
async function newShop(settings = {}) {
  let t = Date.UTC(2026, 11, 2, 10, 0, 0);
  const now = () => new Date((t += 1000));
  const store = createMemoryStore(), auth = createAuth({ store, now });
  const ownerS = await auth.setupOwner({ name: 'Owner', code: '1234' });
  const eng = createEngine({ store, session: ownerS, now });
  await eng.settings.init();
  for (const [k, v] of Object.entries(settings)) await eng.settings.set(k, v);
  return { eng, store, auth, now };
}

test('seed: a new shop gets the dictionary products (quantity 0, prices 0), the same codes, once', async () => {
  const { eng } = await newShop();
  const r = await eng.products.seedDictionary();
  assert.equal(r.added, 30);
  const all = await eng.products.search('', 100);
  assert.equal(all.length, 30);
  assert.deepEqual(all.slice(0, 3).map((p) => [p.sku, p.name]), [['11', 'ciment noir 1kg'], ['12', 'ciment blanc 1kg'], ['13', 'platre']]);
  assert.equal(all.every((p) => p.qty === 0 && p.sale_price === 0 && p.purchase_price === 0), true);
  assert.equal((await eng.products.seedDictionary()).added, 0);                 // once per version
  assert.equal((await eng.products.search('', 100)).length, 30);
});

test('seed: the voice search works at once with the seeded synonyms (French names, Arabic names and words)', async () => {
  const { eng } = await newShop();
  await eng.products.seedDictionary();
  assert.equal((await first(eng, 'جبص')).name, 'platre');
  assert.equal((await first(eng, 'كبس')).name, 'platre');
  assert.deepEqual(await first(eng, '5 مسمار 7'), { name: 'msmar +5', qty: '5', confident: true });
  assert.equal((await first(eng, 'نص اطرو دوليا')).name, 'duliant 1/2 L');
  assert.equal((await first(eng, 'طيرفون ثلطاش')).name, 'terfon 13');
});

test('seed: what the shop already has is not touched or duplicated; deleted products are not brought back', async () => {
  const { eng } = await newShop();
  await eng.products.create({ name: 'Platre', salePrice: '5', purchasePrice: '3', cat: '2' });      // same name, own code
  const r = await eng.products.seedDictionary();
  assert.equal(r.added, 29);
  assert.equal((await eng.products.byName('platre')).sale_price, 50000);
  const jup = await eng.products.byName('jupiter');
  await eng.products.remove(jup.id);
  assert.equal((await eng.products.seedDictionary()).added, 0);
  assert.equal(await eng.products.byName('jupiter'), null);
});

test('seed: owner only; an employee does nothing', async () => {
  const { eng, store, auth, now } = await newShop();
  await auth.addEmployee(await auth.login('1234'), { name: 'Emp', code: '5678' });
  const emp = createEngine({ store, session: await auth.login('5678'), now });
  assert.equal((await emp.products.seedDictionary()).added, 0);
  assert.equal((await eng.products.search('', 100)).length, 0);
});

test('name language: fr <-> ar for the products not renamed; the old name stays a synonym; a renamed product is kept', async () => {
  const { eng } = await newShop();
  await eng.products.seedDictionary();
  const plat = await eng.products.byName('platre'), tr = await eng.products.byName('tube rond');
  await eng.products.update(tr.id, { name: 'ma jaaba' });                                // the shop renamed this one
  const r = await eng.products.setNameLanguage('ar');
  assert.equal(r.renamed >= 25, true);
  assert.equal((await eng.products.search('جبص', 5))[0].name, 'جبص');
  assert.equal((await eng.products.byName('ma jaaba')).sku, tr.sku);
  assert.equal((await first(eng, 'platre')).name, 'جبص');                                // the French name still finds it
  await eng.products.setNameLanguage('fr');
  assert.equal((await eng.products.search('platre', 5))[0].id, plat.id);
});

test('empty products: counted, hidden (setting) or deleted; a product with stock or a price stays', async () => {
  const { eng } = await newShop();
  await eng.products.seedDictionary();
  const p = await eng.products.byName('platre');
  await eng.products.update(p.id, { salePrice: '2', purchasePrice: '1' });
  const j = await eng.products.byName('jupiter'); await eng.products.setQty(j.id, '10');
  assert.equal(await eng.products.emptyCount(), 28);
  await eng.settings.set('hide_empty', true);
  assert.deepEqual((await eng.products.search('', 100)).map((x) => x.name).sort(), ['jupiter', 'platre']);
  assert.equal((await eng.products.voice([{ t: 'سيما', c: 0.8 }])).items.length, 0);   // hidden = not found by voice either
  await eng.settings.set('hide_empty', false);
  assert.equal((await eng.products.search('', 100)).length, 30);
  assert.deepEqual(await eng.products.removeEmpty(), { removed: 28 });
  assert.equal((await eng.products.search('', 100)).length, 2);
  assert.equal(await eng.products.emptyCount(), 0);
});

test('synonyms: the name is the first synonym of every product, automatically', async () => {
  const { eng } = await shop();
  const sp = await eng.products.create({ name: 'vis spax 6,5-2', cat: '1' }), ska = await eng.products.create({ name: 'ska', cat: '1' });
  const all = await eng.products.allSynonyms();
  assert.deepEqual(all[sp.id], ['vis spax 6,5-2']);                                   // a product with no word at all still has its name
  assert.deepEqual(all[ska.id], ['ska']);
  // the box text starts with the name; a name with separators is not cut; a longer text that only begins with the name is not stripped
  await eng.products.setSynonyms(sp.id, 'vis spax 6,5-2 - فيس - سباكس');
  assert.deepEqual(await eng.products.synonyms(sp.id), ['vis spax 6,5-2', 'فيس', 'سباكس']);
  await eng.products.setSynonyms(ska.id, 'ska noir');
  assert.deepEqual(await eng.products.synonyms(ska.id), ['ska', 'ska noir']);
  await eng.products.setSynonyms(ska.id, '');                                         // emptying the box never removes the name
  assert.deepEqual(await eng.products.synonyms(ska.id), ['ska']);
  // renamed: the new name comes first, the old one stays a synonym
  await eng.products.update(ska.id, { name: 'ska eco' });
  assert.deepEqual(await eng.products.synonyms(ska.id), ['ska eco', 'ska']);
});

test('resets (operations and stock) never touch the dictionary nor the learning', async () => {
  const { eng, store } = await shop();
  const p = await eng.products.create({ name: 'dalle zz', purchasePrice: '3', salePrice: '5', qty: '10', cat: '0' });
  await eng.products.setSynonyms(p.id, 'dalle zz - بلاطة - تيل');
  await eng.products.voiceLearn([{ t: 'كبسة' }], p.id);
  await eng.products.voiceStat({ kind: 'auto' });
  const snap = async () => JSON.stringify({ syn: await eng.products.synonyms(p.id), learn: store.export().settings.find((r) => r.key === 'voice_dict')?.value ?? null, rows: await eng.products.search('', 100).then((r) => r.map((x) => x.sku)) });
  const before = await snap(), stats = await eng.products.voiceStats();
  assert.ok(JSON.parse(before).learn);                                                    // the learning really exists before the resets
  await eng.admin.resetOperations();
  assert.equal(await snap(), before);
  await eng.admin.resetStock();
  assert.equal(await snap(), before);                                                      // synonyms, learned words and codes are all still there
  assert.deepEqual(await eng.products.voiceStats(), stats);                                // and so are the voice counters
  const r = await eng.products.voice([{ t: 'بلاطة' }]);
  assert.equal(r.items[0].product.id, p.id);
});
