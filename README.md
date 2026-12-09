# AtCoder Blind Practice

I think AtCoder is a lovely website to practice on. Its problem quality is exceptional. The ideas needed to solve them are insanely good and imaginative and use relatively simple techniques in very clever ways.

While practicing, I don't want the problem letter to give me an approximate idea of how difficult it is, so I used claude to build this chrome
extension that opens a random problem I haven't solved, on the normal AtCoder site, with the letter
hidden. When I get AC, it shows me what the problem's letter was.

## Screenshots

**Solving blind:** no letter, no points, no editorial. The timer sits in the bottom left.

![A problem page with the letter, points and editorial links hidden](screenshots/blind-problem.png)

**After AC:** the letter, points, difficulty and time taken, with a box for a note.

![The same page after solving, with a banner showing the letter and difficulty](screenshots/reveal.png)

**The popup:**

![The extension popup with the Next blind problem button and settings](screenshots/popup.png)

## What it does

- Opens a random unsolved AtCoder Beginner Contest (ABC) problem with its letter, points and URL hidden.
- Lets you choose which letters to include, from A to G. The default is D, E and F.
- Starts a thinking timer (75 minutes by default) and locks the editorial until it ends.
- Notices when you get AC, then shows the letter, points, difficulty and time taken.
- Gives you a box for a short note on each problem, and exports all your notes as a markdown file.

It never submits code for you. You submit on AtCoder as usual.

## Install

You need Google Chrome and an AtCoder account. There is nothing to build.

1. Download this project. On GitHub, click **Code > Download ZIP** and unzip it, or clone it with git.
   Put the folder somewhere permanent, because Chrome loads the extension from it.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the folder that contains `manifest.json`.
5. Click the puzzle icon in the toolbar and pin **AtCoder Blind Practice**.
6. Log in to [atcoder.jp](https://atcoder.jp) and open or refresh any page there.
7. Open the extension. Your username should be filled in; if not, type it.
8. Pick your letters and click **Next blind problem**. The first click loads your submission history,
   which can take a few seconds.

**To update:** replace the files in the same folder, click the reload icon on the extension's card in
`chrome://extensions`, and refresh your AtCoder tabs. Don't click **Remove**: that deletes your notes.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| AtCoder username | detected | Used to look up which problems you have solved |
| Letters to include | D, E, F | Any mix of A to G |
| Thinking timer | 75 minutes | Locks Editorial and Discuss until it ends. With 0 they stay locked until you reveal |
| Google Sheet web app URL | empty | Optional. Logs every AC and its note to a Google Sheet (see below) |

Changing the timer affects the next problem, not the current one.

## Logging solves to a Google Sheet (optional)

After each AC the extension adds a row to the first tab of your sheet, in these columns:

| Date | Problem | Problem Link | Solved on your own | Learnings | General ideas |
| --- | --- | --- | --- | --- | --- |
| date of the AC | `atcoder` | link (filled green) | `Yes` | your note | left for you |

When you edit the note, only that problem's Learnings cell is updated, so anything you change by hand
stays. Problems you gave up on are not logged. Solves from before you set this up are uploaded the first
time. The [Codeforces version](https://github.com/Arshjeet13/codeforces_blind) can log to the same sheet
with the same web app URL. If your sheet uses different columns, change the `appendRow` line in `sheets/Code.gs`.

1. Open (or create) the Google Sheet. A header row is added if its first tab is empty.
2. Click **Extensions → Apps Script**. Delete what is there, paste in [`sheets/Code.gs`](sheets/Code.gs) and save.
3. Click **Deploy → New deployment**. Under **Select type** (the gear) choose **Web app**. Set
   **Execute as** to **Me** and **Who has access** to **Anyone**, then click **Deploy**.
4. Google asks you to authorize the script. It says the app is unverified, because you wrote it:
   click **Advanced → Go to (project name)** and allow it. The script can only edit this spreadsheet.
5. Copy the **Web app URL** (it ends in `/exec`) and paste it into the extension popup.

Keep that URL private: anyone who has it can add rows to your sheet. If it leaks, archive the deployment
(**Deploy → Manage deployments**) and make a new one. If an upload fails, the popup says why and it
retries the next time you solve a problem or edit a note.

## How problems are chosen

- Problems come from ABC 212 onward, from contests that ended at least a day ago.
- They are served 15 contests at a time, newest first. Once you have solved every problem with your
  chosen letters in the newest 15, you move on to the next 15. New contests join the first batch.
- Within a batch the pick is random. Difficulty is never used.
- Problems you give up on come back once nothing else is left in their batch.
- Problems you solved outside the extension are skipped too. Your history refreshes at most once a
  day, so a very recent solve may take a day to count.

## Good to know

- Letters are hidden on the problem, Tasks, Submit and submission pages of the current problem's
  contest. "My Score", "Tasks for printing" and the standings are not changed and can give it away.
- This hides the letter from accidental glances. It does not try to stop you from looking it up.
- Settings, notes and results stay in your browser, unless you set up the Google Sheet. Your AtCoder username is sent to
  [AtCoder Problems](https://kenkoooo.com/atcoder/) (kenkoooo) to fetch your public submission history.

## Development

Plain JavaScript, Manifest V3, no dependencies. With Node.js installed, run the tests with:

```
node --test
```

## Credits

Contest lists, submission history and difficulty estimates come from
[AtCoder Problems](https://github.com/kenkoooo/AtCoderProblems) by kenkoooo. This is an unofficial
project and is not affiliated with AtCoder.
