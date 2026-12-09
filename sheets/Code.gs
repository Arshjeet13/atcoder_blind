/** @OnlyCurrentDoc */  // asks Google for access to this spreadsheet only
// Paste this into your Google Sheet: Extensions > Apps Script, replace everything, save,
// then Deploy > New deployment > Web app (Execute as: Me, Who has access: Anyone).
//
// Writes to the first tab, in this layout (the header is added only if the tab is empty):
//   A Date | B Problem (site) | C Problem Link | D Solved on your own | E Learnings | F General ideas
// A new AC adds a row: date, site ("atcoder" or "codeforces"), link (filled green), "Yes", your note.
// F is left for you. Both the AtCoder and Codeforces blind extensions can use the same deployment.
// If the link is already in column C, only Learnings is updated, so anything else you edit by hand stays.

const HEADERS = ['Date', 'Problem', 'Problem Link', 'Solved on your own', 'Learnings', 'General ideas'];
const SOLVED_GREEN = '#00ff00';

function doPost(e) {
  const r = JSON.parse(e.postData.contents);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
    if (sheet.getLastRow() === 0) sheet.appendRow(HEADERS);
    const links = sheet.getRange(1, 3, sheet.getLastRow(), 1).getValues().map((v) => String(v[0]).trim());
    const i = links.indexOf(r.link);
    if (i >= 0) {
      sheet.getRange(i + 1, 5).setValue(r.note);
    } else {
      sheet.appendRow([new Date(r.endedAt), r.site || 'atcoder', r.link, 'Yes', r.note]);
      const row = sheet.getLastRow();
      sheet.getRange(row, 1).setNumberFormat('dd-mm-yy');
      sheet.getRange(row, 3).setBackground(SOLVED_GREEN);
      sheet.getRange(row, 5).setWrap(true);
    }
  } finally {
    lock.releaseLock();
  }
  return ContentService.createTextOutput('ok');
}
