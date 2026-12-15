# Guitar lessons: how it works

A self-paced guitar course on her phone, from never holding a guitar to playing songs. Built 15 Dec 2026 as
step 1 of the plan (tuner + Levels 0 and 1). Open the Rhythm Shop home page → **Guitar lessons** (`/guitar.html`).
Add it to her phone's home screen from the browser menu so it opens like an app.

## For her

1. Type your name. Then tap **Start**.
2. Tap the **🎤 bar** at the top once and allow the microphone. With a guitar-to-phone adapter, plug it in first.
3. **Tune first, every time:** the **Tuner** button at the top. Play one string open; it says *tighten* or *loosen*.
   All six boxes turn green when they're in tune.
4. Lessons open one after another. Each one is a few short parts:
   - **reading** (what to do, with a drawing),
   - **find the note** (play it, hold it a moment, the bar fills),
   - **drills** (the app names a note, you play it: get 7 of 8),
   - **I play, you play** (it plays a few notes, then it's your turn; three tries each),
   - **songs** as guitar tab, sliding to the line on the left: first **Wait for me** (each note waits), then **play
     along** with piano, bass and a click.
5. Pass the mark and the next lesson opens. Stars: 3 = every part first try. **Skip for now** is allowed, but the lesson
   only counts once its marks are passed.
6. **Song shelf** on the home screen: songbook tunes that use only notes she already knows. More open as she learns.

## The lessons (Level 0 and 1)

| Lesson | What | Mark |
|---|---|---|
| 0-1 Your guitar | Parts, plugging in, how to hold it, first sound | the app hears her |
| 0-2 The six strings | E A D G B E, play each open | 7 of 8 in the drill |
| 0-3 Tuning | Tighten / loosen, the tuner | all six in tune |
| 0-4 Picking | Holding the pick, first "I play, you play" | 4 phrases |
| 1-1 Your first frets | Finger numbers, F and G on the high E | 7 of 8, 3 phrases |
| 1-2 The B string | B C D | 8 of 10, 3 phrases |
| 1-3 Hot Cross Buns | Reading tab, first song | 70% along |
| 1-4 Mary Had a Little Lamb | | 70% slower, 75% full speed |
| 1-5 The G string | G A, all eight notes, Au Clair de la Lune | 8 of 10, 70% |
| 1-6 Ode to Joy | | 70% |
| 1-7 Level 1 test | Every note, phrases, Ode to Joy full speed | 10 of 12, 3 phrases, 75% |

## Settings (⚙)

Name · left-handed (mirrors the drawings) · how close counts in songs · **Line up my timing** (pluck an open string on
8 clicks; do it once, it makes play-along fair) · start over.

## Good to know

- **Headphones or the adapter** help a lot in play-along: otherwise the phone may hear the band instead of her.
- Progress is saved on the Rhythm Shop server (`/api/kv`, key `guitar-progress`), so it follows her to another device
  and to the TV later. Only results are saved (which notes, right or wrong, scores, minutes). Never any sound.
- Tested in a browser with a pretend guitar. **Not yet tried with a real guitar and her phone.**

## For the next Claude

- Files: `public/guitar.html` (the page), `public/js/guitar/guitar-core.js` (the ear: Practice Mode's McLeod pitch finder
  on a copy slowed 4x so the low E fits; note events; tab positions; tuner maths; "I play, you play" scoring),
  `public/js/guitar/lessons.js` (the course, pure data), songs from `public/js/tv/flute-songs.js` moved into first
  position by `GuitarCore.fitTransposition` (bookSpec's `transpose` + `lead` options), judged with Flute Hero's judge.
- The course rule, checked by `tests/guitar.test.js`: **a step never asks for a note before a lesson teaches it**
  (lessons list `teaches`), songs included. Add a lesson = an entry in `lessons.js`; the test says if it breaks the rule.
- `P.log` (last 400 results) is what the Claude coach (step 4 of the plan) will read. Keep results numbers only.
- Next in the plan (see ai-context `personal/rhythm-shop.md`, *Guitar lessons*): 2 TV mode + a coaching script for
  Brian + family band; 3 chords (Levels 2-3); 4 Claude coach + weekly report; 5 rock levels + her own songs.
