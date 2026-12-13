import test from 'node:test';
import assert from 'node:assert/strict';
import { joinNumbers, numberOf, parseCommand, runCommand } from './voice-cmd.js';
import { parseSpoken, spokenQty } from './voice-match.js';

test('compound numbers', () => {
  for (const [s, v] of [['خمسة وعشرين', '25'], ['مية وخمسين', '150'], ['الف و ميتين', '1200'], ['vingt cinq', '25'], ['soixante dix', '70'], ['quatre vingt douze', '92'], ['cent cinquante', '150'], ['vingt et un', '21'], ['dix huit', '18']]) assert.equal(numberOf(s), v, s);
  assert.equal(parseSpoken('خمسة وعشرين سيما').qty, '25');
  assert.equal(parseSpoken('عشرين سيما').qty, '20');
  assert.equal(joinNumbers('جوج سيما و خمسة جبس'), 'جوج سيما و خمسة جبس');
  assert.equal(joinNumbers('اثنين و خمسة'), 'اثنين و خمسة');
  assert.equal(spokenQty('مية وخمسين'), '150');
});
test('commands', () => {
  const line = { kind: 'product', name: 'sima', qty: '2' }, cart = [line], hist = [{ line, prev: null }];
  assert.equal(parseCommand('سيما', spokenQty), null);
  runCommand(parseCommand('الكمية خمسة وعشرين', spokenQty), cart, hist); assert.equal(line.qty, '25');
  runCommand(parseCommand('تراجع', spokenQty), cart, hist); assert.equal(cart.length, 0);
  assert.equal(runCommand(parseCommand('احذف الأخير', spokenQty), cart, hist), null);
});
