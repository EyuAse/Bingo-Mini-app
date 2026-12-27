import assert from 'node:assert/strict';
import { gameEngine } from '../game/BingoGameEngine.ts';

function createDateAtEATHour(hour: number, minute: number = 0): Date {
  const utcHour = (hour - 3 + 24) % 24;
  const d = new Date();
  d.setUTCHours(utcHour, minute, 0, 0);
  return d;
}

async function main() {
  const engine = gameEngine as any;
  if (engine.intervals.has('master_lobby')) clearInterval(engine.intervals.get('master_lobby'));
  if (engine.intervals.has('master_ball')) clearInterval(engine.intervals.get('master_ball'));
  if (engine.intervals.has('master_winner')) clearInterval(engine.intervals.get('master_winner'));

  const room10 = engine.getRoom('room-10');
  const room20 = engine.getRoom('room-20');
  const room50 = engine.getRoom('room-50');
  const room100 = engine.getRoom('room-100');

  // Start in 05:59 AM EAT night sleep state with 1 real player ticket waiting
  room10.phase = 'lobby';
  room10.dynamicBotTarget = 0;
  room10.targetBotsToSeed = [];
  room10.opponentCards = [];
  room10.tickets.clear();
  room10.tickets.set('real-user-1', [
    { cartelaId: 77, cardMatrix: [], betAmount: 10, isAutoPlay: true, userName: 'Tester', userId: 'real-user-1' }
  ]);

  // 1. At 05:59 AM EAT, must remain 0 bots
  const changedAt559 = gameEngine.refreshRoom10ScheduleIfNeeded(createDateAtEATHour(5, 59), true);
  assert.equal(changedAt559, false);
  assert.equal(room10.dynamicBotTarget, 0);
  assert.equal(room10.opponentCards.length, 0);

  // 2. At 06:00 AM EAT, must wake up to 10-15 bots and preserve real-user-1's ticket & Rooms 20/50/100
  const wokeAt600 = gameEngine.refreshRoom10ScheduleIfNeeded(createDateAtEATHour(6, 0), true);
  assert.equal(wokeAt600, true);
  assert.ok(room10.dynamicBotTarget >= 10 && room10.dynamicBotTarget <= 15, `Expected 10-15 bots, got ${room10.dynamicBotTarget}`);
  assert.ok(room10.opponentCards.length >= 1, 'Room 10 should seed bots on 06:00 AM wakeup');
  assert.equal(room10.tickets.get('real-user-1')?.[0]?.cartelaId, 77, 'Real player ticket must be preserved');
  assert.equal(room20.opponentCards.length, 0, 'Room 20 must remain 0 bots');
  assert.equal(room50.opponentCards.length, 0, 'Room 50 must remain 0 bots');
  assert.equal(room100.opponentCards.length, 0, 'Room 100 must remain 0 bots');

  // 3. At 01:00 AM EAT when idle (0 tickets, 0 connected clients), must return to 0 bots
  room10.tickets.clear();
  room10.activeSockets.clear();
  room10.activeUsers.clear();
  const sleptAt100 = gameEngine.refreshRoom10ScheduleIfNeeded(createDateAtEATHour(1, 0), true);
  assert.equal(sleptAt100, true);
  assert.equal(room10.dynamicBotTarget, 0);
  assert.equal(room10.opponentCards.length, 0);

  console.log('✅ Room 10 morning wakeup & night sleep transition tests PASSED!');
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
