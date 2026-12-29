// How many of some 30 companies answer now? The numbers are the engine's own public ones, which its author renews.
import { ask } from '../track.mjs';
const { carriers } = await (await fetch('https://raw.githubusercontent.com/plhery/universal-parcel-scraper/main/benchmark/carriers.json')).json();
const numbers = carriers.filter((_, i) => i % 3 === 0).map(c => c.numbers[0]);
const answers = await Promise.all(numbers.map(async ({ number, postcode }) => {
  const a = await ask({ number, postcode });
  console.error(number, a.carriers?.[0]?.name ?? '', a.scans?.length ?? a.why ?? a.need);
  return Boolean(a.scans?.length);
}));
console.log(answers.filter(Boolean).length);
process.exit(0);
