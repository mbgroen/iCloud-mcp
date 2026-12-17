/**
 * Removes secrets from any text before it leaves the process: tool results,
 * error messages and log lines. The password is replaced in its plain form and
 * in the encodings a library might put in an error (Base64 of Basic auth, URL
 * encoding).
 */

export class Redactor {
  private readonly needles: string[];

  constructor(secrets: string[]) {
    const needles = new Set<string>();
    for (const secret of secrets) {
      if (!secret || secret.length < 4) continue;
      needles.add(secret);
      needles.add(encodeURIComponent(secret));
      needles.add(Buffer.from(secret, 'utf8').toString('base64'));
    }
    // Longest first, so a secret that contains another is replaced whole.
    this.needles = [...needles].sort((a, b) => b.length - a.length);
  }

  redact(text: string): string {
    let output = text;
    for (const needle of this.needles) {
      output = output.split(needle).join('[verborgen]');
    }
    // Basic auth headers built from the login and the password.
    return output.replace(/(Basic\s+)[A-Za-z0-9+/=]{8,}/g, '$1[verborgen]');
  }
}

/** Builds the redactor for a configuration: password, and login:password pairs. */
export function redactorFor(appleId: string, mailAddress: string, password: string): Redactor {
  const secrets = [password];
  for (const login of new Set([appleId, mailAddress])) {
    if (login && password) secrets.push(`${login}:${password}`);
  }
  return new Redactor(secrets);
}
