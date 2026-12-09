// Hand-written chooser rules, one line of text: "lead>2:defensive;lead<-2:aggressive;neutral".
// Clauses are read in order; the first whose test holds names the option; an entry without a test is the default.
// A test is <feature><op><value> with op one of < > <= >= =. An option is named in full or by the end of its name.

export type Features = Record<string, unknown>;

/** The option name the rule picks among `names`, or undefined when no clause applies or the name is unknown. */
export function ruleChoice(features: Features, names: readonly string[], rule: string): string | undefined {
  const named = (name: string): string | undefined =>
    names.find((option) => option === name) ?? names.find((option) => option.endsWith(name));
  for (const clause of rule.split(';').map((entry) => entry.trim()).filter(Boolean)) {
    const match = /^(\w+)\s*(<=|>=|<|>|=)\s*(-?[\w.]+)\s*:\s*(.+)$/.exec(clause);
    if (!match) return named(clause);
    const [, feature, op, raw, name] = match as unknown as [string, string, string, string, string];
    const value = features[feature];
    const number = Number(raw);
    const holds =
      op === '='
        ? String(value) === raw
        : typeof value !== 'number'
          ? false
          : op === '<'
            ? value < number
            : op === '>'
              ? value > number
              : op === '<='
                ? value <= number
                : value >= number;
    if (holds) return named(name);
  }
  return undefined;
}
