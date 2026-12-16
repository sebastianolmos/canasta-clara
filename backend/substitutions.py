"""Consented, bidirectional substitutions for loose first-grade fruit."""
from dataclasses import dataclass


@dataclass(frozen=True)
class Relation:
    first: str
    second: str
    reason: str
    legacy: bool = False


FUJI = "Manzana|Fuji royal|Primera"
RELATIONS = (
    Relation(FUJI, "Plátano|Sin especificar|Primera", "Fruta para colación, cambia el alimento.", True),
    Relation(FUJI, "Manzana|Granny Smith|Primera", "Otra manzana de primera, cambia la acidez."),
    Relation("Naranja|Lane Late|Primera", "Naranja|Valencia|Primera",
             "Otra naranja de primera, cambia la variedad."),
)


def relation(source, target):
    for row in (source, target):
        if (row.category, row.unit, row.measure, row.amount, row.pack) != ("Frutas", "$/kilo", "g", 1000, 0):
            return None
    if source.week_end != target.week_end:
        return None
    for rule in RELATIONS:
        if {source.description, target.description} == {rule.first, rule.second}:
            return rule
    return None


def eligible(rows):
    fruits = [row for row in rows if row.category == "Frutas"]
    result = {}
    for source in fruits:
        for target in fruits:
            rule = relation(source, target)
            if rule:
                result.setdefault(source.description, {})[target.description] = {
                    "reason": rule.reason, "legacy": rule.legacy,
                }
    return result
