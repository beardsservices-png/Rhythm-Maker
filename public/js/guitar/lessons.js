// lessons.js — the guitar course (Dec 2026), written for a 10-13 year old who has never held a guitar, learning on her
// own phone. Brian asked for levels, modules and marks to hit, with "you play, she plays". Pure data, no DOM.
//
// A lesson is a list of steps. Step types:
//   read   { title, text (simple HTML), pic? }   an explanation; pic = a drawing the page makes (see guitar.html)
//   any    { say }                               play any note (the first sound; checks the ear hears her)
//   tune   {}                                    the tuner, all six strings
//   find   { midi, say? }                        play that one note (held a moment)
//   drill  { pool, count, pass }                 the app names notes at random; she plays each; pass = how many right
//   echo   { phrases, pass }                     "I play, you play": it plays a short phrase, she plays it back
//                                                (3 tries each); pass = how many phrases she gets
//   song   { song, mode: wait|along, speed, pass }  a songbook tune as guitar tab; along = with the band, pass = % score
//   chord      { chord }                         strum that chord until every note of it rings
//   chordDrill { pool, count, pass }             the app shows a chord, she strums it once
//   changes    { a, b, seconds, goal }           one-minute changes: clean switches between two chords
//   strum      { chord, pattern, bpm, bars, pass }  strum on the clicks (pattern: 16 per bar, D down, U up)
//   chordSong  { song, mode, speed, pass }       a songbook tune or a jam: the chords slide to the line, she strums them
// chords = the shapes a lesson adds (see GuitarCore.CHORDS); a step never asks for a chord before it is taught.
// coach = notes for whoever sits with her (what to watch, what to say), shown in the coach panel (TV, or a setting on the phone).
// teaches = the notes a lesson adds (a song on the shelf unlocks once she knows all of its notes).
// MIDI: 40 low E, 45 A, 50 D, 55 G, 59 B, 64 high E (open strings); +1 per fret.
//
// Earlier things come back: every drill and test mixes in what came before, and the Level 1 test covers it all.

const GuitarLessons = (() => {
  const LEVELS = [
    { id: 0, title: 'Meet your guitar', blurb: 'Hold it, name the strings, tune it, and pick your first notes.' },
    { id: 1, title: 'First notes', blurb: 'Press your first frets and play your first songs, on the three thinnest strings.' },
    { id: 2, title: 'First chords', blurb: 'One-finger chords, then real ones: E minor, A minor, E, D and A.' },
    { id: 3, title: 'Strumming and songs', blurb: 'Keep a steady strum, the down-up pattern, quicker changes, songs and a rock jam.' },
    { id: 4, title: 'Rock guitar', blurb: 'Coming next: power chords, palm muting and riffs. Finish Level 3 first.', soon: true }
  ];

  // Strum patterns: one bar of sixteenths, D = down, U = up, . = nothing.
  const PAT = { quarters: 'D...D...D...D...', eighths: 'D.U.D.U.D.U.D.U.', famous: 'D...D.U...U.D.U.' };
  // Jams: backing tracks for chord practice (chords and a rock beat, no tune). Chord progressions belong to nobody.
  const JAMS = [
    { id: 'jam-am-e', label: 'Jam: A minor and E', bpm: 84, bar: 16, beat: 'rock', notes: 'r:16 | r:16 | r:16 | r:16 | r:16 | r:16 | r:16 | r:16', chords: 'Am | E | Am | E | Am | E | Am | Am' },
    { id: 'jam-d-a', label: 'Jam: D and A', bpm: 88, bar: 16, beat: 'rock', notes: 'r:16 | r:16 | r:16 | r:16 | r:16 | r:16 | r:16 | r:16', chords: 'D | A | D | A | D | A | D | D' },
    { id: 'jam-em-d', label: 'Jam: E minor and D', bpm: 92, bar: 16, beat: 'rock', notes: 'r:16 | r:16 | r:16 | r:16 | r:16 | r:16 | r:16 | r:16', chords: 'Em | D | Em | D | Em | D | Em | Em' },
    { id: 'jam-four', label: 'Rock jam: Em C G D', bpm: 88, bar: 16, beat: 'rock', notes: 'r:16 | r:16 | r:16 | r:16 | r:16 | r:16 | r:16 | r:16 | r:16 | r:16 | r:16 | r:16', chords: 'Em | C | G | D | Em | C | G | D | Em | C | G | D' }
  ];

  const L = [
    // ── Level 0 ──
    { id: '0-1', coach: { watch: ['The guitar body on her right leg (left if left-handed), neck pointing slightly up, back straight.', 'The amp volume starts at zero and comes up slowly.'], say: ['There is no wrong way to make a first sound.', 'Shoulders loose: if anything hurts, stop and shake it out.'] }, level: 0, title: 'Your guitar', minutes: 5, teaches: [], steps: [
      { type: 'read', title: 'The parts', pic: 'parts', text: `
        <p>The <b>headstock</b> at the end has the <b>tuning pegs</b>: turning one makes its string higher or lower.</p>
        <p>The long <b>neck</b> has metal lines called <b>frets</b>. Pressing a string down just behind a fret changes its note.</p>
        <p>The <b>body</b> has the <b>pickups</b> (they "hear" the strings), the <b>volume knob</b>, and the <b>jack</b> where the cable plugs in.</p>` },
      { type: 'read', title: 'Plugging in', text: `
        <p>An electric guitar is quiet on its own: it needs an <b>amp</b> (or headphones through one).</p>
        <p><b>Turn the amp's volume all the way down first</b>, plug the cable into the guitar and the amp, switch on, then turn it up slowly.
        Turn the guitar's own volume knob up too.</p>
        <p>If you have a <b>guitar-to-phone adapter</b>, plug the guitar into it and the adapter into this phone. The app then hears
        the guitar directly, which works best of all. Use headphones in the adapter.</p>
        <p>No amp or adapter? Put the phone close to the guitar's strings. It works, just less well.</p>` },
      { type: 'read', title: 'How to hold it', text: `
        <p>Sit on a chair without arms, back straight, feet flat.</p>
        <p>Rest the guitar's body on your <b>right leg</b> (left leg if you are left-handed). The neck points to your left, a little upward.</p>
        <p>Your strumming arm rests on top of the body. Your other hand holds the neck, with your <b>thumb behind</b> it, like holding a cup.</p>
        <p>Keep your shoulders loose. If anything hurts, stop and shake it out. Little and often is how everyone learns.</p>` },
      { type: 'any', say: 'Pluck any string, any way you like. The app is checking it can hear you.' }
    ] },
    { id: '0-2', coach: { watch: ['She looks to find the string she means, instead of guessing.', 'The other strings are not ringing along (a light hand on them stops that).'], say: ['Eddie Ate Dynamite, Good Bye Eddie: say it together.', 'Thick string = low E, thin string = high E.'] }, level: 0, title: 'The six strings', minutes: 8, teaches: [40, 45, 50, 55, 59, 64], steps: [
      { type: 'read', title: 'Six strings, six names', pic: 'strings', text: `
        <p>From the <b>thickest</b> (nearest your face) to the <b>thinnest</b> (nearest the floor):</p>
        <p class="big">E &nbsp; A &nbsp; D &nbsp; G &nbsp; B &nbsp; E</p>
        <p>A way to remember them: <b>E</b>ddie <b>A</b>te <b>D</b>ynamite, <b>G</b>ood <b>B</b>ye <b>E</b>ddie.</p>
        <p>The thick one is the <b>low E</b> and the thin one is the <b>high E</b>: same name, very different sound.
        Guitar players also number them: the thin high E is string 1, the thick low E is string 6.</p>
        <p>"Open" means you play the string without pressing anything.</p>` },
      { type: 'find', midi: 40, say: 'Play the thickest string, open: the low E.' },
      { type: 'find', midi: 45, say: 'Now the next one down: the A string.' },
      { type: 'find', midi: 50, say: 'Next: the D string.' },
      { type: 'find', midi: 55, say: 'Next: the G string.' },
      { type: 'find', midi: 59, say: 'Next: the B string.' },
      { type: 'find', midi: 64, say: 'And the thinnest: the high E.' },
      { type: 'drill', pool: [40, 45, 50, 55, 59, 64], count: 8, pass: 7, say: 'Play the open string I name. Get 7 of 8.' }
    ] },
    { id: '0-3', coach: { watch: ['She turns the right peg: follow the string up to its peg.', 'Small turns. If the note jumps way up, stop and loosen a little.'], say: ['Too low: tighten. Too high: loosen.', 'You can turn while she plays the string, then swap.'] }, level: 0, title: 'Tuning', minutes: 6, teaches: [], steps: [
      { type: 'read', title: 'Why tune?', text: `
        <p>Strings slowly go out of tune, so guitar players tune <b>every time</b> they pick up the guitar. It takes a minute once you know how.</p>
        <p>Play one string, open. The tuner says if it is <b>too low</b> or <b>too high</b>.</p>
        <p><b>Too low: tighten</b> that string's tuning peg a little. <b>Too high: loosen</b> it a little.
        Turn slowly, a tiny bit at a time, and play the string again.</p>
        <p>Not sure which way tightens? Turn a little and listen: if the note goes up, that's tightening.</p>` },
      { type: 'tune' }
    ] },
    { id: '0-4', coach: { watch: ['Pick between the thumb and the side of the first finger, only the tip showing.', 'The wrist does the moving, not the whole arm.'], say: ['Listen to the whole phrase first, then play.', 'Hum it together if she loses the order.'] }, level: 0, title: 'Picking', minutes: 8, teaches: [], steps: [
      { type: 'read', title: 'Holding the pick', text: `
        <p>Hold the pick between your <b>thumb</b> and the <b>side of your first finger</b>, with just the tip showing.</p>
        <p>Pick with small movements from the wrist, not the whole arm. For now, pick <b>down</b> (toward the floor).</p>
        <p>Rest your other fingers lightly on the guitar's body if that helps you aim.</p>` },
      { type: 'read', title: 'I play, you play', text: `
        <p>Now the app plays a few notes, and <b>then it's your turn</b> to play them back, the same order.</p>
        <p>The notes are shown in boxes: which string, and <b>0</b> means open. You get three tries at each one.</p>` },
      { type: 'echo', pass: 4, phrases: [[40, 40, 40], [45, 45, 40, 40], [64, 64, 59, 59], [55, 50, 55, 50], [40, 45, 50, 55, 59, 64]] }
    ] },
    // ── Level 1 ──
    { id: '1-1', coach: { watch: ['Fingertip, not the flat of the finger, just behind the fret wire (not on top of it).', 'Thumb behind the neck, wrist not bent hard.', 'Short nails on the fretting hand help a lot.'], say: ['Sore fingertips are normal for the first weeks: 10 to 15 minutes a day beats an hour once a week.', 'A buzz means: closer to the fret, or a little firmer.'] }, level: 1, title: 'Your first frets', minutes: 10, teaches: [65, 67], steps: [
      { type: 'read', title: 'Finger numbers', text: `
        <p>Your fretting hand's fingers have numbers: <b>1</b> = pointer, <b>2</b> = middle, <b>3</b> = ring, <b>4</b> = pinky.</p>
        <p>Here's the easy rule: <b>fret 1 uses finger 1, fret 2 uses finger 2, fret 3 uses finger 3.</b></p>` },
      { type: 'read', title: 'Pressing a fret', pic: { neck: [65] }, text: `
        <p>Press the string with the <b>tip</b> of your finger, <b>just behind</b> the fret (not on top of it). Thumb behind the neck.</p>
        <p>Press firm enough that it rings clearly, not as hard as you can. A buzz means: closer to the fret, or a little firmer.</p>
        <p>Your fingertips will feel sore for the first weeks. That's normal, and it's why short practice every day beats one long one.</p>` },
      { type: 'find', midi: 64, say: 'Warm-up: the high E string, open.' },
      { type: 'find', midi: 65, say: 'High E string, fret 1, finger 1. This note is F.' },
      { type: 'find', midi: 67, say: 'High E string, fret 3, finger 3. This note is G.' },
      { type: 'drill', pool: [64, 65, 67], count: 8, pass: 7, say: 'Play the note I show. Get 7 of 8.' },
      { type: 'echo', pass: 3, phrases: [[64, 65, 67], [67, 65, 64], [64, 67, 64], [65, 65, 64, 64]] }
    ] },
    { id: '1-2', coach: { watch: ['Finger 3 on fret 3 (not the pinky).', 'Fingers hover close to the strings when not pressing.'], say: ['Same rule: fret 1 finger 1, fret 3 finger 3.'] }, level: 1, title: 'The B string', minutes: 10, teaches: [60, 62], steps: [
      { type: 'read', title: 'Three notes on the B string', pic: { neck: [59, 60, 62] }, text: `
        <p>The B string is the second thinnest. Open it's <b>B</b>, fret 1 is <b>C</b>, fret 3 is <b>D</b>.</p>
        <p>Same rule as before: fret 1 finger 1, fret 3 finger 3.</p>` },
      { type: 'find', midi: 59, say: 'B string, open.' },
      { type: 'find', midi: 60, say: 'B string, fret 1, finger 1: C.' },
      { type: 'find', midi: 62, say: 'B string, fret 3, finger 3: D.' },
      { type: 'drill', pool: [59, 60, 62, 64, 65, 67], count: 10, pass: 8, say: 'Both strings now. Get 8 of 10.' },
      { type: 'echo', pass: 3, phrases: [[64, 62, 60], [60, 62, 64], [59, 60, 62, 64], [67, 65, 64, 62]] }
    ] },
    { id: '1-3', coach: { watch: ['Eyes on the screen more than on her hands, as she gets used to it.', 'She keeps going after a miss in the play-along.'], say: ['Wait for me first: no rush.', 'Real players miss notes and keep going. 70% passes.'] }, level: 1, title: 'First song: Hot Cross Buns', minutes: 8, teaches: [], steps: [
      { type: 'read', title: 'Reading tab', pic: 'tab', text: `
        <p>Guitar music is often written as <b>tab</b>: six lines, one per string, with the <b>thin high E on top</b>.</p>
        <p>A number on a line = which fret to press on that string. <b>0</b> = open.</p>
        <p>In the game the notes slide toward the line on the left. Play each one as it reaches the line.</p>
        <p>First, <b>Wait for me</b>: each note waits until you play it. No rush.</p>` },
      { type: 'song', song: 'hot-cross', mode: 'wait' },
      { type: 'read', title: 'Now with the band', text: `
        <p>This time the song keeps going, with a piano, a bass and a click to keep time, a bit slower than normal.</p>
        <p>Missing a note is fine: keep going and catch the next one. That's what real players do. <b>70%</b> passes.</p>
        <p>Tip: headphones (or the adapter) stop the phone hearing the band instead of you.</p>` },
      { type: 'song', song: 'hot-cross', mode: 'along', speed: 0.75, pass: 70 }
    ] },
    { id: '1-4', coach: { watch: ['Smooth moves between strings, not big jumps of the hand.'], say: ['Slow is smooth, and smooth gets fast.'] }, level: 1, title: 'Mary Had a Little Lamb', minutes: 10, teaches: [], steps: [
      { type: 'drill', pool: [60, 62, 64, 67], count: 8, pass: 7, say: 'Warm-up: the notes in this song. Get 7 of 8.' },
      { type: 'song', song: 'mary', mode: 'wait' },
      { type: 'song', song: 'mary', mode: 'along', speed: 0.75, pass: 70 },
      { type: 'song', song: 'mary', mode: 'along', speed: 1, pass: 75 }
    ] },
    { id: '1-5', coach: { watch: ['Finger 2 for fret 2 on the G string, not touching the B string below it.'], say: ['Eight notes now: that is a real start.'] }, level: 1, title: 'The G string', minutes: 10, teaches: [55, 57], steps: [
      { type: 'read', title: 'Two notes on the G string', pic: { neck: [55, 57] }, text: `
        <p>The G string is the third thinnest. Open it's <b>G</b>; <b>fret 2, finger 2</b> is <b>A</b>.</p>
        <p>Now you know eight notes: G A on the G string, B C D on the B string, E F G on the high E.</p>` },
      { type: 'find', midi: 55, say: 'G string, open.' },
      { type: 'find', midi: 57, say: 'G string, fret 2, finger 2: A.' },
      { type: 'echo', pass: 3, phrases: [[55, 57, 59], [59, 57, 55], [55, 57, 59, 60], [62, 60, 59, 57, 55]] },
      { type: 'drill', pool: [55, 57, 59, 60, 62, 64, 65, 67], count: 10, pass: 8, say: 'All eight notes. Get 8 of 10.' },
      { type: 'song', song: 'au-clair', mode: 'wait' },
      { type: 'song', song: 'au-clair', mode: 'along', speed: 0.75, pass: 70 }
    ] },
    { id: '1-6', coach: { watch: ['The three-string moves: G string to B string to high E.'], say: ['Beethoven wrote this 200 years ago: she is playing a classic.'] }, level: 1, title: 'Ode to Joy', minutes: 10, teaches: [], steps: [
      { type: 'read', title: 'A famous one', text: `<p>Beethoven wrote this tune 200 years ago and it's still everywhere. It uses all three strings.</p>` },
      { type: 'song', song: 'ode', mode: 'wait' },
      { type: 'song', song: 'ode', mode: 'along', speed: 0.75, pass: 70 }
    ] },
    { id: '1-7', coach: { watch: ['Nerves: remind her she can retry any part.'], say: ['Whatever the score, celebrate finishing the test.'] }, level: 1, title: 'Level 1 test', minutes: 10, teaches: [], test: true, steps: [
      { type: 'read', title: 'Show what you know', text: `<p>Three parts: name-that-note, I play / you play, and Ode to Joy at full speed. Pass all three and Level 1 is done.</p>` },
      { type: 'drill', pool: [40, 45, 50, 55, 57, 59, 60, 62, 64, 65, 67], count: 12, pass: 10, say: 'Every note so far, open strings too. Get 10 of 12.' },
      { type: 'echo', pass: 3, phrases: [[64, 62, 60, 62], [55, 57, 59, 60], [67, 65, 64, 62, 60], [40, 45, 50, 55]] },
      { type: 'song', song: 'ode', mode: 'along', speed: 1, pass: 75 }
    ] },

    // ── Level 2: chords ──
    { id: '2-1', coach: { watch: ['Fingertip pressing just behind fret 1, the other fingers out of the way.', 'The pick brushes only the 3 thinnest strings: small and smooth from the wrist.'], say: ['It\'s the C note she already knows: now two more strings ring with it.', 'A chord box is a picture of the neck standing up: the thick string on the left.'] },
      level: 2, title: 'What a chord is: easy C', minutes: 10, teaches: [], chords: ['easyC'], steps: [
      { type: 'read', title: 'Several notes at once', pic: { chord: 'easyC' }, text: `
        <p>A <b>chord</b> is several notes ringing together. You already know <b>C</b>: the B string, fret 1. Press it, then brush the pick
        across the <b>3 thinnest strings</b> in one smooth move. G, C and E ring together: that's a <b>C chord</b>.</p>
        <p><b>Reading a chord box:</b> it's the neck standing up. The 6 lines are the strings, with the <b>thick low E on the left</b>.
        Dots show where to press; the number is the finger. <b>o</b> = play it open, <b>x</b> = don't play that string.</p>` },
      { type: 'chord', chord: 'easyC' },
      { type: 'read', title: 'Strumming', text: `
        <p>Strumming is one smooth brush across the strings, <b>down</b>, from the wrist. Aim at just the strings the chord uses.</p>
        <p>Next, strum on the clicks: one strum every click. The arrows slide to the line, strum as each one gets there.</p>` },
      { type: 'strum', chord: 'easyC', pattern: PAT.quarters, bpm: 70, bars: 4, pass: 70 }
    ] },
    { id: '2-2', coach: { watch: ['Finger 3 on the high E for G (the G note she knows), finger 1 for G7.', 'Only the 4 thinnest strings ringing.'], say: ['G7 is G with one note changed: listen how it wants to go back to C.'] },
      level: 2, title: 'Easy G and G7', minutes: 10, teaches: [], chords: ['easyG', 'easyG7'], steps: [
      { type: 'read', title: 'Easy G', pic: { chord: 'easyG' }, text: `<p>Finger 3 on the <b>high E, fret 3</b> (that's the G note you know). Strum the <b>4 thinnest strings</b>.</p>` },
      { type: 'chord', chord: 'easyG' },
      { type: 'read', title: 'Easy G7', pic: { chord: 'easyG7' }, text: `<p>The same, but finger 1 on the <b>high E, fret 1</b> (F). It sounds like it wants to go home to C.</p>` },
      { type: 'chord', chord: 'easyG7' },
      { type: 'chordDrill', pool: ['easyC', 'easyG', 'easyG7'], count: 6, pass: 5, say: 'Play the chord I show. Get 5 of 6.' }
    ] },
    { id: '2-3', coach: { watch: ['She starts moving her finger on the last beat before the change, not after.'], say: ['Every clean change counts. Slow and clean beats fast and messy.', 'Count the changes with her out loud.'] },
      level: 2, title: 'Changing chords: C and G', minutes: 12, teaches: [], steps: [
      { type: 'read', title: 'One-minute changes', text: `
        <p>Guitar players practise changes like this: switch between two chords as many times as you can in <b>one minute</b>.
        Each clean switch counts. Do it every day and the number climbs fast.</p>
        <p>The trick: start moving on the <b>last beat</b> before the change.</p>` },
      { type: 'changes', a: 'easyC', b: 'easyG', seconds: 60, goal: 12 },
      { type: 'chordSong', song: 'hot-cross', mode: 'wait' },
      { type: 'chordSong', song: 'hot-cross', mode: 'along', speed: 0.75, pass: 70 }
    ] },
    { id: '2-4', coach: { watch: ['Fingers on their tips, arched, so the open strings ring.', 'All six strings strummed.'], say: ['E minor is the first full chord: all six strings!'] },
      level: 2, title: 'E minor: a full chord', minutes: 10, teaches: [], chords: ['Em'], steps: [
      { type: 'read', title: 'Two fingers, six strings', pic: { chord: 'Em' }, text: `
        <p><b>Finger 2</b> on the A string, fret 2. <b>Finger 3</b> on the D string, fret 2. Strum <b>all six strings</b>.</p>
        <p>Stand your fingers up on their tips, so they don't touch the open strings next to them.</p>` },
      { type: 'chord', chord: 'Em' },
      { type: 'strum', chord: 'Em', pattern: PAT.quarters, bpm: 80, bars: 4, pass: 75 },
      { type: 'chordDrill', pool: ['Em', 'easyC', 'easyG'], count: 6, pass: 5, say: 'Mix them up. Get 5 of 6.' }
    ] },
    { id: '2-5', coach: { watch: ['A minor: the low E string not strummed.', 'E major is the same shape one string thicker: the hand moves as one.'], say: ['Am and E are the same shape, just moved: that\'s why this change gets easy.'] },
      level: 2, title: 'A minor and E', minutes: 12, teaches: [], chords: ['Am', 'E'], steps: [
      { type: 'read', title: 'A minor', pic: { chord: 'Am' }, text: `
        <p>Finger 1 on the B string fret 1 (the C you know), finger 2 on the D string fret 2, finger 3 on the G string fret 2.
        Strum <b>five strings</b>: start on the A string, not the low E.</p>` },
      { type: 'chord', chord: 'Am' },
      { type: 'read', title: 'E major: the same shape, moved', pic: { chord: 'E' }, text: `
        <p>Take the A minor shape and move it <b>one string thicker</b>: finger 1 on the G string fret 1, finger 2 on the A string fret 2,
        finger 3 on the D string fret 2. Now strum <b>all six</b>.</p>` },
      { type: 'chord', chord: 'E' },
      { type: 'changes', a: 'Am', b: 'E', seconds: 60, goal: 10 },
      { type: 'chordSong', song: 'jam-am-e', mode: 'along', speed: 0.75, pass: 65 }
    ] },
    { id: '2-6', coach: { watch: ['D: a little triangle of fingers; only the 4 thinnest strings.', 'A: three fingers squeezed into fret 2; the high E must still ring.'], say: ['If the high E won\'t ring on A, roll the fingers a little or try 2-1-3.'] },
      level: 2, title: 'D and A', minutes: 12, teaches: [], chords: ['D', 'A'], steps: [
      { type: 'read', title: 'D major', pic: { chord: 'D' }, text: `
        <p>A triangle: finger 1 on the G string fret 2, finger 3 on the B string fret 3, finger 2 on the high E fret 2.
        Strum the <b>4 thinnest strings</b>.</p>` },
      { type: 'chord', chord: 'D' },
      { type: 'read', title: 'A major', pic: { chord: 'A' }, text: `
        <p>Three fingers side by side on <b>fret 2</b>: D string (finger 1), G string (finger 2), B string (finger 3). The high E stays open.
        Strum <b>five strings</b>. It's a squeeze: that's normal.</p>` },
      { type: 'chord', chord: 'A' },
      { type: 'changes', a: 'D', b: 'A', seconds: 60, goal: 10 },
      { type: 'chordSong', song: 'jam-d-a', mode: 'along', speed: 0.75, pass: 65 }
    ] },
    { id: '2-7', coach: { watch: ['Nerves: every part can be retried.'], say: ['Eight chords already: most beginner songs use only these.'] },
      level: 2, title: 'Level 2 test', minutes: 12, teaches: [], test: true, steps: [
      { type: 'read', title: 'Show what you know', text: `<p>Name-that-chord with all eight, one minute of E minor to A minor, and Mary Had a Little Lamb strummed with the band.</p>` },
      { type: 'chordDrill', pool: ['easyC', 'easyG', 'easyG7', 'Em', 'Am', 'E', 'D', 'A'], count: 10, pass: 8, say: 'All eight chords. Get 8 of 10.' },
      { type: 'changes', a: 'Em', b: 'Am', seconds: 60, goal: 12 },
      { type: 'chordSong', song: 'mary', mode: 'along', speed: 1, pass: 75 }
    ] },

    // ── Level 3: strumming and songs ──
    { id: '3-1', coach: { watch: ['The strumming hand keeps moving like a pendulum, even when it misses the strings.'], say: ['Count out loud: 1, 2, 3, 4. Then 1 and 2 and…'] },
      level: 3, title: 'Keep it steady', minutes: 12, teaches: [], steps: [
      { type: 'read', title: 'The beat', text: `<p>Count <b>1, 2, 3, 4</b> with the clicks and strum on every number. Keep your arm moving even between strums.</p>` },
      { type: 'strum', chord: 'Em', pattern: PAT.quarters, bpm: 90, bars: 8, pass: 80 },
      { type: 'read', title: 'Down and up', text: `
        <p>Now strum <b>down on the numbers</b> and <b>up on the "and"s</b>: 1 and 2 and 3 and 4 and.</p>
        <p>Up-strums are lighter and only catch the thinner strings. That's how it should sound.</p>` },
      { type: 'strum', chord: 'Em', pattern: PAT.eighths, bpm: 70, bars: 4, pass: 70 },
      { type: 'chordSong', song: 'jam-em-d', mode: 'along', speed: 0.75, pass: 70 }
    ] },
    { id: '3-2', coach: { watch: ['On the missing strum (beat 3) the hand still swings down, just misses the strings.'], say: ['Down, down-up, up-down-up: say it while she plays.'] },
      level: 3, title: 'The famous pattern', minutes: 12, teaches: [], steps: [
      { type: 'read', title: 'Down, down-up, up-down-up', text: `
        <p>This one is in thousands of songs: <b>down, down-up, up-down-up</b>. On beat 3 the hand swings down <b>without</b> hitting the strings,
        so the next up-strum lands in time.</p>` },
      { type: 'strum', chord: 'Am', pattern: PAT.famous, bpm: 70, bars: 4, pass: 65 },
      { type: 'strum', chord: 'easyG', pattern: PAT.famous, bpm: 75, bars: 4, pass: 70 }
    ] },
    { id: '3-3', coach: { watch: ['C to A minor: finger 1 stays put on the B string, the other two drop in.'], say: ['Look for the finger that stays: it makes the change easy.'] },
      level: 3, title: 'Faster changes', minutes: 12, teaches: [], steps: [
      { type: 'read', title: 'The finger that stays', text: `<p>Easy C to A minor: <b>finger 1 stays</b> on the B string, fret 1; the other two just drop in. Look for a finger that can stay put in every change.</p>` },
      { type: 'changes', a: 'easyC', b: 'Am', seconds: 60, goal: 20 },
      { type: 'changes', a: 'Em', b: 'easyG', seconds: 60, goal: 18 },
      { type: 'changes', a: 'D', b: 'A', seconds: 60, goal: 18 }
    ] },
    { id: '3-4', coach: { watch: ['She keeps strumming through a fumbled change instead of stopping.'], say: ['Songs are where it all comes together.'] },
      level: 3, title: 'Songs with chords', minutes: 12, teaches: [], steps: [
      { type: 'chordSong', song: 'mary', mode: 'along', speed: 1, pass: 75 },
      { type: 'chordSong', song: 'lightly-row', mode: 'along', speed: 0.75, pass: 70 },
      { type: 'chordSong', song: 'ode', mode: 'along', speed: 0.75, pass: 70 }
    ] },
    { id: '3-5', coach: { watch: ['Rock feel: steady down-strums, a bit louder.'], say: ['These four chords (in different keys) are in a huge number of rock and pop songs.'] },
      level: 3, title: 'Rock jam: four chords', minutes: 12, teaches: [], steps: [
      { type: 'read', title: 'Four famous chords', text: `<p><b>E minor, C, G, D</b>, round and round, with a rock beat. Change on each bar. Easy C and easy G are fine here.</p>` },
      { type: 'chordSong', song: 'jam-four', mode: 'wait' },
      { type: 'chordSong', song: 'jam-four', mode: 'along', speed: 0.75, pass: 70 },
      { type: 'chordSong', song: 'jam-four', mode: 'along', speed: 1, pass: 75 }
    ] },
    { id: '3-6', coach: { watch: ['Whatever happens: this is the end of the chord course so far. Celebrate it.'], say: ['Real songs from here on.'] },
      level: 3, title: 'Level 3 test', minutes: 12, teaches: [], test: true, steps: [
      { type: 'read', title: 'Show what you know', text: `<p>D to A changes, the famous strumming pattern, and the rock jam at full speed.</p>` },
      { type: 'changes', a: 'D', b: 'A', seconds: 60, goal: 20 },
      { type: 'strum', chord: 'Em', pattern: PAT.famous, bpm: 75, bars: 4, pass: 70 },
      { type: 'chordSong', song: 'jam-four', mode: 'along', speed: 1, pass: 75 },
      { type: 'chordSong', song: 'frere-jacques', mode: 'along', speed: 1, pass: 75 }
    ] }
  ];

  // What the coach panel says for each kind of step (on top of the lesson's own notes).
  const STEP_COACH = {
    read: 'Read it out loud together, then ask her to show you on the guitar.',
    any: 'Any sound at all passes: this only checks the phone hears the guitar.',
    tune: 'Small turns, one string at a time. All six boxes go green when it is in tune.',
    find: 'Let her hold the note a moment: the bar fills while it rings in tune.',
    drill: 'Find it first, then play: speed comes later. A miss shows the right spot.',
    echo: 'Let her listen all the way through before she starts. Three tries per phrase.',
    song: 'Wait for me: the notes stop until she plays them. Play along: keep going after a miss.',
    chord: 'Strum it and let it ring: the bar fills when every string of the chord is heard. A hint says which string is the problem.',
    chordDrill: 'One strum per chord: it is judged right after the strum. Getting the shape ready first is the skill.',
    changes: 'Count the changes with her. Clean counts, so slow is fine.',
    strum: 'Strum on the line, in time with the clicks. The hand keeps moving even on a missed beat.',
    chordSong: 'Change chords as the block reaches the line. Keep strumming through a fumbled change.'
  };
  const byId = id => L.find(l => l.id === id) || null;
  const ofLevel = lv => L.filter(l => l.level === lv);
  /** The lessons in order; a lesson opens when the one before it is done (and a level when the last level is done). */
  function status(done) {
    let open = true;
    return L.map(l => { const s = done[l.id] ? 'done' : open ? 'next' : 'locked'; if (!done[l.id]) open = false; return { lesson: l, state: s }; });
  }
  function known(done) { const s = new Set(); L.forEach(l => { if (done[l.id]) l.teaches.forEach(m => s.add(m)); }); return s; }
  function knownChords(done) { const s = new Set(); L.forEach(l => { if (done[l.id]) (l.chords || []).forEach(c => s.add(c)); }); return s; }
  const jamById = id => JAMS.find(j => j.id === id) || null;
  return { LEVELS, LESSONS: L, STEP_COACH, JAMS, PAT, byId, ofLevel, status, known, knownChords, jamById };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = GuitarLessons;
