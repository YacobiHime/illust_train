// スマホ版の「Google ドライブとつなぐ」の手順（connect.js）のテスト
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Connect = require('../src/connect.js');

test('入れてもらう名前は短く、Google Cloud の決まりに合う', () => {
  assert.match(Connect.NAME.project, /^[a-z][a-z0-9-]{2,28}[a-z0-9]$/); // 4〜30文字
  assert.match(Connect.NAME.account, /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/); // 6〜30文字
  assert.ok(Connect.NAME.project.length <= 8 && Connect.NAME.account.length <= 8);
});

test('どの手順にも、すること・できたしるし・困ったときがあり、開くのは Google のページだけ', () => {
  for (const pc of [false, true]) {
    for (const s of Connect.steps(pc)) {
      assert.ok(s.title && s.do.length && typeof s.done === 'string' && s.help.length, s.id);
      for (const d of s.do) {
        const text = d.text || d;
        assert.strictEqual((text.match(/\*\*/g) || []).length % 2, 0, text);
        if (d.open) assert.match(d.open, /^https:\/\/(console\.cloud|myaccount)\.google\.com\//);
      }
    }
  }
});

test('PC を使うときだけ、鍵を移す手順と PC の鍵を消すことが入る', () => {
  const ids = (pc) => Connect.steps(pc).map((s) => s.id);
  assert.deepStrictEqual(ids(true).filter((x) => !ids(false).includes(x)), ['move']);
  const clean = (pc) => JSON.stringify(Connect.steps(pc).find((s) => s.id === 'clean').do);
  assert.ok(!/PC/.test(clean(false)) && /PC/.test(clean(true)));
});

test('端から端まで進めて戻れる。つながるまでは、鍵を渡す手順で止まる', () => {
  const walk = (connected) => { const c = { step: 'account', pc: false }; const seen = [c.step]; for (let i = 0; i < 20; i++) { const n = Connect.move(c, 1, connected); if (!n || n === c.step) break; c.step = n; seen.push(n); if (Connect.at(c, connected).step.id !== n) break; } return seen; };
  assert.deepStrictEqual(walk(true), Connect.steps(false).map((s) => s.id));
  assert.strictEqual(Connect.at({ step: 'use', pc: false }, false).step.id, 'key');
  assert.strictEqual(Connect.at({ step: 'use', pc: false }, true).step.id, 'use');
  assert.strictEqual(Connect.move({ step: 'clean', pc: false }, 1, true), '');
  assert.strictEqual(Connect.move({ step: 'account', pc: false }, -1, false), 'account');
  assert.strictEqual(Connect.at({ step: '昔の手順', pc: false }, true).i, 0);
  assert.strictEqual(Connect.at({ step: 'move', pc: false }, true).i, 0);
});

test('すぐ開き直したときだけ、続きから始める', () => {
  const c = { step: 'api', pc: false, at: 1e9 };
  assert.ok(Connect.canResume(c, 1e9 + 60000));
  assert.ok(!Connect.canResume(c, 1e9 + Connect.RESUME));
  assert.ok(!Connect.canResume(null, 1e9));
});

test('読み物（drive-setup.md）にも、同じページと同じ名前が書いてある', () => {
  const doc = fs.readFileSync(path.join(__dirname, '../docs/drive-setup.md'), 'utf8');
  for (const s of Connect.steps(true)) for (const d of s.do) if (d.open) assert.ok(doc.includes(d.open), d.open);
  for (const n of Object.values(Connect.NAME)) assert.ok(doc.includes(`\`${n}\``), n);
});
