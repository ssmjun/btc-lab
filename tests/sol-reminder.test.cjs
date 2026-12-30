'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const read=require('../sol-reminder')
test('only the selected SOL market displays the contact reminder',()=>{
 for(const s of ['BTCUSDT','ETHUSDT','SOL',''])assert.equal(read(s,75,'live'),null)
})
test('contact wording updates on either side of 80 and survives a retrace',()=>{
 const state=p=>read('SOLUSDT',p,'live')
 assert.equal(state(60.24).text,'연락할 때까지 19.76불 남음')
 assert.equal(state(79.99).short,'0.01불 남음')
 assert.equal(state(80).kind,'at')
 assert.equal(state(80.01).short,'0.01불 초과')
 assert.equal(state(85).kind,'over')
 assert.equal(state(78).short,'2.00불 남음')
})
test('archive, replay and stale quotes cannot masquerade as live SOL prices',()=>{
 for(const mode of ['saved','replay','waiting'])assert.equal(read('SOLUSDT',85,mode).short,'')
 for(const price of [null,0,-1,'79',NaN,Infinity])assert.equal(read('SOLUSDT',price,'live').kind,'waiting')
})
