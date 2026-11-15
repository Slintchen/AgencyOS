import test from 'node:test';import assert from 'node:assert/strict';import {settings,serverOrigin} from '../settings.mjs';
test('desktop accepts HTTPS or local development only; clamps appearance without UI/script injection',()=>{
  assert.equal(serverOrigin('https://example.com/'),'https://example.com');
  assert.equal(serverOrigin('http://127.0.0.1:3001'),'http://127.0.0.1:3001');
  for(const v of ['http://example.com','https://u:p@example.com','file:///C:/x','https://example.com/api/v1','https://example.com/?token=x'])assert.throws(()=>serverOrigin(v));
  assert.deepEqual(settings({opacity:9,blur:99,mode:'<script>'}),{server:'https://trpg.farstar.live',mode:'triangle',opacity:0.6,blur:24,background:null});
});
