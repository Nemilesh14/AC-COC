'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {liveCoach} = require('../runtime/usb-live.cjs');

test('USB coach reads frames automatically, prioritizes questions, resumes and cancels on stop', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const calls = [], events = [];
  let frames = 0;
  const coach = liveCoach({
    keyFor: () => 'test', post: event => events.push(event),
    capture: async () => ({mime:'image/jpeg', data:String(++frames)}),
    modelAsk: (seat, instruction, input, keys, signal, limits, options) =>
      new Promise(resolve => calls.push({input, signal, resolve, options}))
  });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const settings = {seat:'openai/test', seconds:5, briefing:'Enter from the east.'};
  assert.throws(() => coach.start({...settings, seat:'ollama/test'}), /hosted/);
  coach.start(settings);
  await flush();
  assert.equal(calls[0].input.briefing, settings.briefing);
  t.mock.timers.tick(10000);
  assert.equal(frames, 1);
  coach.question('Should I use my last Freeze now?');
  await flush();
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(calls[1].options.images[0].data, '2');
  calls[0].resolve({call:'Stale action'});
  calls[1].resolve({urgency:'soon', call:'Hold the Freeze until your Balloons enter the Air Defense’s range.', why:'The Balloons are still outside its range.'});
  await flush();
  const replies = events.filter(e => e.call);
  assert.equal(replies.length, 1);
  assert.equal(replies[0].question, 'Should I use my last Freeze now?');
  assert.equal(replies[0].urgency, 'soon');
  t.mock.timers.tick(5000);
  await flush();
  assert.equal(calls[2].input.question, '');
  assert.equal(calls[2].input.previousCall, replies[0].call);
  coach.stop();
  assert.equal(calls[2].signal.aborted, true);
  calls[2].resolve({call:'Late reply'});
  await flush();
  t.mock.timers.tick(10000);
  assert.equal(frames, 3);
  assert.equal(events.at(-1).active, false);
});

test('missing hosted key stops before reading the screen', async () => {
  const events = [];
  const coach = liveCoach({keyFor: () => null, capture: () => assert.fail('unexpected capture'), post: e => events.push(e)});
  coach.start({seat:'google/test', seconds:3});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(events.at(-1).active, false);
  assert.match(events.at(-1).message, /API key/);
});
