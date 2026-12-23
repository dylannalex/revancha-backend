import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const staged = process.argv.includes('--staged');
const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

const files = (
  staged
    ? git('diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z')
    : git('ls-files', '-z')
)
  .split('\0')
  .filter(Boolean);

const forbiddenName = /(^|\/)(\.env|\.dev\.vars)(\..*)?$|\.(pem|p12|key)$/;
const secretPatterns = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /GOCSPX-[\w-]{20,}/,
  /\bgh[pousr]_\w{30,}/,
  /\bgithub_pat_\w{30,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\b(SECRET|TOKEN|PASSWORD|API_KEY|BETTER_AUTH_SECRET|GOOGLE_CLIENT_SECRET|CLOUDFLARE_API_TOKEN)\s*[=:]\s*["']?[A-Za-z0-9+/_-]{20,}/,
];

const problems = files.flatMap((file) => {
  if (forbiddenName.test(file)) return [`${file}: environment and key files must not be committed`];
  const content = staged ? git('show', `:${file}`) : readFileSync(file, 'utf8');
  return secretPatterns.some((pattern) => pattern.test(content))
    ? [`${file}: looks like it contains a secret`]
    : [];
});

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`No secrets found in ${files.length} files.`);
