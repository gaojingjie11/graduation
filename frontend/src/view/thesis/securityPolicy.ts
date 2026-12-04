interface PolicyMatrix {
  labels: string[];
  rows: number[][];
}

type PolicyComparison =
  | { kind: "match"; selected: number[]; vector: number[] }
  | { kind: "denied" | "invalid"; selected: number[] };

// Use the same ordered leaves and AND precedence as the policy compiler.
export function comparePolicy(expression: string, matrix: PolicyMatrix, attributes: ReadonlySet<string>): PolicyComparison {
  const tokens = expression.match(/[A-Za-z0-9_.:@-]+|[()]/g) ?? [];
  const invalid: PolicyComparison = { kind: "invalid", selected: [] };
  if (!tokens.length || tokens.length > 256 || tokens.join("") !== expression.replace(/\s/g, "")) {
    return invalid;
  }
  let position = 0;
  let leafIndex = 0;
  const precedence: Record<string, number> = { OR: 1, AND: 2 };

  function parse(minimum = 1): number[] | null {
    const token = tokens[position++];
    let rows: number[] | null;
    if (token === "(") {
      rows = parse();
      if (tokens[position++] !== ")") throw new Error("Unclosed policy group");
    } else {
      if (!token || token === ")" || token === "AND" || token === "OR" || token !== matrix.labels[leafIndex]) {
        throw new Error("Invalid policy leaf");
      }
      const index = leafIndex++;
      rows = attributes.has(token) ? [index] : null;
    }
    while ((precedence[tokens[position]] ?? 0) >= minimum) {
      const operator = tokens[position++];
      const right = parse(precedence[operator] + 1);
      if (operator === "OR") rows = rows ?? right;
      else rows = rows && right ? [...rows, ...right] : null;
    }
    return rows;
  }

  try {
    const selected = parse();
    const width = matrix.rows[0]?.length;
    if (position !== tokens.length || leafIndex !== matrix.labels.length || leafIndex !== matrix.rows.length
      || !width || matrix.rows.some((row) => row.length !== width)) return invalid;
    if (!selected) return { kind: "denied", selected: [] };
    const vector = matrix.rows[0].map((_, column) => selected.reduce((sum, row) => sum + matrix.rows[row][column], 0));
    if (!vector.every((entry, column) => entry === (column === 0 ? 1 : 0))) return invalid;
    return { kind: "match", selected, vector };
  } catch {
    return invalid;
  }
}
