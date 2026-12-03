"""Paper algorithm 4 for monotone policies and unit-weight reconstruction."""

from dataclasses import dataclass
import re

TOKEN = re.compile(r"[A-Za-z0-9_.:@-]+|[()]")
MAX_LEAVES = 64


@dataclass(frozen=True)
class Node:
    value: str
    left: "Node | None" = None
    right: "Node | None" = None


@dataclass(frozen=True)
class Policy:
    root: Node
    labels: tuple[str, ...]
    rows: tuple[tuple[int, ...], ...]

    def select(self, attributes: set[str]) -> tuple[int, ...] | None:
        """Select an authorized subtree and return its leaf indices."""
        leaves = iter(range(len(self.labels)))

        def visit(node: Node) -> tuple[int, ...] | None:
            if node.left is None:
                row = next(leaves)
                return (row,) if node.value in attributes else None
            assert node.right is not None
            left, right = visit(node.left), visit(node.right)
            if node.value == "OR":
                return left if left is not None else right
            if left is not None and right is not None:
                return left + right
            return None

        return visit(self.root)


def spm_gen(expression: str) -> Policy:
    """Parse AND before OR. AND splits a share into parent-minus-mask and mask."""
    if len(expression) > 8192:
        raise ValueError("policy too large")
    tokens = TOKEN.findall(expression)
    if not tokens or len(tokens) > MAX_LEAVES * 4 or "".join(tokens) != "".join(expression.split()):
        raise ValueError("invalid policy characters")
    position = 0

    def peek() -> str:
        return tokens[position] if position < len(tokens) else ""

    def consume() -> str:
        nonlocal position
        token = peek()
        position += 1
        return token

    def atom() -> Node:
        token = consume()
        if token == "(":
            node = parse(0)
            if consume() != ")":
                raise ValueError("unclosed policy group")
            return node
        if token in ("", ")", "AND", "OR"):
            raise ValueError("expected policy attribute")
        return Node(token)

    precedence = {"OR": 1, "AND": 2}

    def parse(minimum: int) -> Node:
        node = atom()
        while peek() in precedence and precedence[peek()] >= minimum:
            operator = consume()
            node = Node(operator, node, parse(precedence[operator] + 1))
        return node

    root = parse(0)
    if position != len(tokens):
        raise ValueError("expected policy operator")
    columns = 1
    leaves: list[tuple[str, dict[int, int]]] = []

    def build(node: Node, vector: dict[int, int]) -> None:
        nonlocal columns
        if node.left is None:
            leaves.append((node.value, vector))
            return
        assert node.right is not None
        if node.value == "OR":
            build(node.left, vector)
            build(node.right, vector)
            return
        mask = columns
        columns += 1
        build(node.left, {**vector, mask: -1})
        build(node.right, {mask: 1})

    build(root, {0: 1})
    if len(leaves) > MAX_LEAVES:
        raise ValueError("too many policy leaves")
    return Policy(root, tuple(label for label, _ in leaves),
                  tuple(tuple(vector.get(i, 0) for i in range(columns)) for _, vector in leaves))
