const test=require('node:test'),assert=require('node:assert/strict');
require('../data/typography');
const T=globalThis.SubtitleMineTypography;
test('all typography preferences default to the existing appearance',()=>{
  assert.deepEqual(T.settings(),T.defaults);assert.equal(T.fields.length,4);
  assert.ok(Object.values(T.defaults).every(v=>v===1));
});
test('font and spacing values normalize independently and clamp malformed values',()=>{
  for(const field of T.fields){
    for(const bad of [null,undefined,'',' ',false,true,{},[],Infinity,NaN,'nope'])assert.equal(T.normalize(field,bad),1);
    assert.equal(T.normalize(field,0),field.min);assert.equal(T.normalize(field,100),field.max);
    assert.equal(T.normalize(field,'1.25'),1.25);assert.equal(T.normalize(field,1.23),1.25);
  }
  assert.deepEqual(T.settings({subtitleMineOriginalScale:1.75,subtitleMineTranslationScale:.75,subtitleMineLineSpacing:1.25,subtitleMineRowSpacing:.5,unrelated:99}),{
    subtitleMineOriginalScale:1.75,subtitleMineTranslationScale:.75,subtitleMineLineSpacing:1.25,subtitleMineRowSpacing:.5
  });
});
