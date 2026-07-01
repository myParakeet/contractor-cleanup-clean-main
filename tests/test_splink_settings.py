"""Tests for converting beginner-editable YAML blocking rules into safe SQL."""

from contractor_cleanup.splink_settings import build_blocking_rules, non_empty_equality_rule
from contractor_cleanup.splink_settings import build_settings


def test_non_empty_blocking_rule_guards_blank_values():
    # Blank values should not match each other. Otherwise, every missing phone
    # number could become candidate evidence.
    sql = non_empty_equality_rule(["phone_match_key"])
    assert "l.phone_match_key = r.phone_match_key" in sql
    assert "l.phone_match_key <> ''" in sql
    assert "r.phone_match_key <> ''" in sql


def test_build_blocking_rules_from_config():
    rules = build_blocking_rules({"blocking_rules": [{"columns": ["name_norm", "postal5"]}]})
    assert len(rules) == 1


def test_build_settings_uses_configured_em_controls():
    settings = build_settings({"training": {"em_convergence": 0.002, "max_iterations": 7}})

    assert settings.em_convergence == 0.002
    assert settings.max_iterations == 7
