'use strict';
const { test, expect } = require('@playwright/test');

/* Runs the app's own engines on made-up logs. */
async function boot(page) {
  await page.goto('/');
  await page.waitForFunction(() => typeof window.ensureWorkoutReady === 'function');
  await page.evaluate(() => window.ensureWorkoutReady());
  await page.waitForFunction(() => window.InjuriesDB && window.ExDB && window.MesocycleEngine && window.NutritionMath);
  await page.evaluate(() => {
    window.S.set('trainingPlan', null);
    window.__ago = n => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return window.localISO ? window.localISO(d) : localISO(d); };
    window.__log = (ago, kg, extra) => ({ date: window.__ago(ago), exercises: [{ name: 'Barbell Bench Press', sets: [Object.assign({ weight: kg, reps: 8, done: true }, extra || {})] }] });
  });
}

test('deload is one week, does not stack, and the block starts again', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(() => {
    const at = day => { S.set('mesocycle', { start: __ago(day), weeks: 4, deloadWeek: 4, focus: 'x' }); return MesocycleEngine.weekIndex() + (MesocycleEngine.isDeload() ? 'D' : ''); };
    const weeks = [0, 7, 14, 21, 28, 40, 49, 52].map(at);
    at(23); /* two days into the deload week */
    S.set('workouts', [__log(12, 100, { rpe: 7 })]);
    const loads = [];
    for (let i = 0; i < 4; i++) {
      const kg = ProgEngine.suggest('Barbell Bench Press', 'hypertrophy');
      loads.push(kg);
      S.set('workouts', S.g('workouts').concat([__log(1, kg, { rpe: 6 })]));
    }
    at(28); /* first day of the next block: last deload log was yesterday */
    const after = ProgEngine.suggest('Barbell Bench Press', 'hypertrophy');
    return { weeks, loads, after };
  });
  expect(out.weeks).toEqual(['1', '2', '3', '4D', '1', '2', '4D', '4D']);
  expect(out.loads).toEqual([90, 90, 90, 90]);
  expect(out.after).toBeGreaterThanOrEqual(100);
});

test('no RPE logged still moves the load up', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(() => {
    S.set('mesocycle', { start: __ago(0), weeks: 4, deloadWeek: 4, focus: 'x' });
    S.set('workouts', [__log(1, 100)]);
    return [AutoregEngine.nextWeightDelta('Barbell Bench Press').deltaKg, ProgEngine.suggest('Barbell Bench Press', 'hypertrophy'), ProgEngine.suggest('Barbell Bench Press', 'strength')];
  });
  expect(out).toEqual([null, 101.25, 102.5]);
});

test('injury filter blocks the risky lifts and leaves the safe ones', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(() => {
    const q = (id, names, severity) => {
      S.set('user.limitations', []);
      S.set('user.injuries', [{ id, severity: severity || 2, recovered: false }]);
      return names.map(n => InjuriesDB.shouldAvoidExercise(n).avoid);
    };
    return {
      cuff: q('rotator_cuff', ['Barbell Bench Press', 'Overhead Press', 'Face Pulls', 'Leg Press']),
      neck: q('neck', ['Shrugs', 'Dumbbell Shrug', 'Leg Press']),
      ankle: q('left_ankle', ['Box Jump', 'Jumping Jacks', 'Barbell Curl']),
      upperBack: q('upper_back', ['Barbell Row', 'Barbell Curl', 'Barbell Bench Press']),
      knee: q('left_knee', ['Back Squat', 'Leg Press', 'Barbell Curl']),
      mild: q('rotator_cuff', ['Barbell Bench Press'], 1),
      empty: (() => {
        const gaps = [];
        InjuriesDB.injuries.forEach(inj => {
          S.set('user.injuries', [{ id: inj.id, severity: 2, recovered: false }]);
          ['chest', 'back', 'shoulders', 'biceps', 'triceps', 'core'].forEach(g => {
            const n = ExDB.db.filter(e => e.grp === g && !InjuriesDB.shouldAvoidExercise(e.n).avoid).length;
            if (n < 5) gaps.push(inj.id + ':' + g + ':' + n);
          });
        });
        return gaps;
      })()
    };
  });
  expect(out.cuff).toEqual([true, true, false, false]);
  expect(out.neck).toEqual([true, true, false]);
  expect(out.ankle).toEqual([true, true, false]);
  expect(out.upperBack).toEqual([true, false, false]);
  expect(out.knee).toEqual([true, false, false]);
  expect(out.mild).toEqual([false]);
  expect(out.empty).toEqual([]);
});

test('5/3/1 training max is about 90% of 1RM; linear programs use their real sets', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(() => {
    const user = S.g('user');
    S.set('workouts', []);
    S.set('user.split', '531');
    S.set('programState', { bench: { w: 100, tm: 115, fails: 0, week: 0 } });
    ProgramEngine.setWorking('bench', 100);
    const tm = S.g('programState').bench.tm;
    S.set('user.split', 'starting_strength');
    ProgramEngine.setWorking('squat', 100); ProgramEngine.setWorking('deadlift', 100);
    const ss = [ProgramEngine.prescribe('Back Squat', user).sets.length, ProgramEngine.prescribe('Deadlift', user).sets.length];
    ProgramEngine.onFinish({ exercises: ['Back Squat', 'Deadlift'].map(name => ({ name, sets: [{ done: true }] })) });
    const up = [S.g('programState').squat.w, S.g('programState').deadlift.w];
    S.set('user.split', 'stronglifts');
    return { tm, ss, up, sl: ProgramEngine.prescribe('Back Squat', user).sets.length };
  });
  expect(out).toEqual({ tm: 105, ss: [3, 1], up: [102.5, 105], sl: 5 });
});

test('no calorie cut when underweight or under 18, and the floor is named', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(() => {
    const f = o => { const n = NutritionMath.fromUser(Object.assign({ gender: 'female', height: 165, age: 25, daysPerWeek: 3, goal: 'fat_loss' }, o)); return [n.calories - n.tdee, n.line]; };
    return { thin: f({ weight: 45 }), teen: f({ weight: 60, age: 16 }), normal: f({ weight: 75, daysPerWeek: 5 }), floor: f({ weight: 60, daysPerWeek: 1, age: 30 }) };
  });
  expect(out.thin[0]).toBe(0);
  expect(out.thin[1]).toContain('talk to a doctor');
  expect(out.teen[0]).toBe(0);
  expect(out.normal[0]).toBeLessThan(-300);
  expect(out.normal[1]).toContain('TDEE − 20%');
  expect(out.floor[1]).toContain('minimum safe level');
});

test('rest days do not count as training days in a row; no check-in is said plainly', async ({ page }) => {
  await boot(page);
  const out = await page.evaluate(() => {
    S.set('recovery', {});
    S.set('user.gymDays', []);
    S.set('workouts', [12, 10, 8, 5, 3, 1].map(d => __log(d, 60)));
    const spaced = StreakEngine.trainingRun();
    const deloadTip = CoachEngine.insights().some(m => m.t === 'Deload Signal');
    S.set('workouts', [5, 4, 3, 2, 1].map(d => __log(d, 60)));
    const run = StreakEngine.trainingRun();
    const tip2 = CoachEngine.insights().some(m => m.t === 'Deload Signal');
    go('recovery');
    return { spaced, deloadTip, run, tip2, text: document.getElementById('view').innerText };
  });
  expect(out.spaced).toBe(1);
  expect(out.deloadTip).toBe(false);
  expect(out.run).toBe(5);
  expect(out.tip2).toBe(true);
  expect(out.text.toLowerCase()).toContain('no check-in yet (estimate)');
});
