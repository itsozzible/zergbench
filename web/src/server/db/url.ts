// postgres.js forwards unknown URL parameters as server settings, which Postgres rejects.
const clientOnly = [
  'channel_binding',
  'sslcert',
  'sslkey',
  'sslpassword',
  'sslcrl',
  'sslcrldir',
  'sslcompression',
  'sslsni',
  'ssl_min_protocol_version',
  'ssl_max_protocol_version',
  'gssencmode',
  'gssdelegation',
  'krbsrvname',
  'requirepeer',
  'require_auth',
  'requiressl',
  'load_balance_hosts',
];

export function connectionOptions(databaseUrl: string): { url: string; ssl: 'verify-full' | null } {
  const url = new URL(databaseUrl);
  for (const name of clientOnly) url.searchParams.delete(name);
  const mode = url.searchParams.get('sslmode');
  // postgres.js require mode alone skips certificate verification.
  const verify = mode === 'require' || mode === 'verify-ca' || mode === 'verify-full';
  if (verify) url.searchParams.delete('sslmode');
  return { url: url.href, ssl: verify ? 'verify-full' : null };
}
