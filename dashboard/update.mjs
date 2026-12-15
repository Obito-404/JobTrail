import { parseArgs } from 'node:util';
import { dataDirectory, readSnapshot, refreshPage } from './snapshot.mjs';

const { values } = parseArgs({ options: { 'data-dir': { type: 'string' }, summary: { type: 'boolean' } } });
const snapshot = readSnapshot(dataDirectory(values['data-dir']));
refreshPage(snapshot);
if (values.summary) {
  process.stdout.write(JSON.stringify({ generatedAt: snapshot.generatedAt, platforms: snapshot.platformStats, summary: snapshot.summary }, null, 2) + '\n');
}
