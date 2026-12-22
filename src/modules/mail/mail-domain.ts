/** Provedores de e-mail abertos: ninguém pode provar que é dono desses domínios. */
const WEBMAIL = /^(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|icloud|me|bol|uol|terra|ig|globo|globomail|zipmail|r7|proton|protonmail|zoho|zohomail|aol|gmx)\.(com|com\.br|net|me)$/;

export const domainOf = (address: string) => address.slice(address.lastIndexOf('@') + 1).trim().toLowerCase();
export const isWebmail = (domain: string) => WEBMAIL.test(domain);

/** Mesmo domínio, ou um é subdomínio do outro. */
export const domainsOverlap = (a: string, b: string) => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);

/** `Nome <a@b.com>` ou `a@b.com`. */
export function parseAddress(from: string): { name?: string; address: string } {
  const m = from.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  return m ? { name: m[1] || undefined, address: m[2].trim() } : { address: from.trim() };
}
