'use strict';

const fs = require('node:fs');
const path = require('node:path');
const htmllint = require('htmllint');

const htmlDirectory = path.resolve(process.argv[2] || path.join(__dirname, '../src/html'));
const configPath = path.resolve(__dirname, '../.htmllintrc.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));

async function lintHtmlFiles() {
  const filenames = fs.readdirSync(htmlDirectory).filter((filename) => filename.endsWith('.html'));
  let totalIssues = 0;

  for (const filename of filenames) {
    const filePath = path.join(htmlDirectory, filename);
    const source = fs.readFileSync(filePath, 'utf8');
    const issues = await htmllint(source, config);

    totalIssues += issues.length;

    if (issues.length > 0) {
      console.log(`\n${filePath}`);
      issues.forEach((issue) => {
        const message = issue.msg || htmllint.messages.renderIssue(issue);
        console.log(`line ${issue.line}\tcol ${issue.column}\t${message} (${issue.code})`);
      });
    }
  }

  return totalIssues;
}

lintHtmlFiles().then((totalIssues) => {
  if (totalIssues > 0) {
    process.exitCode = 1;
  }
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
