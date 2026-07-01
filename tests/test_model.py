"""Tests for Splink runtime setup that should not require real Splink execution."""

import pandas as pd
import pytest

from contractor_cleanup import model


class FakeConnection:
    def __init__(self) -> None:
        self.executed: list[str] = []

    def execute(self, sql: str) -> None:
        self.executed.append(sql)


class FakeDuckDBModule:
    def __init__(self, connection: FakeConnection) -> None:
        self.connection = connection

    def connect(self, _: str) -> FakeConnection:
        return self.connection


class FakeDuckDBAPI:
    def __init__(self, connection: FakeConnection) -> None:
        self.connection = connection


class FakeSplinkDataFrame:
    def __init__(self, df: pd.DataFrame) -> None:
        self.df = df

    def as_pandas_dataframe(self) -> pd.DataFrame:
        return self.df


class FakeTraining:
    def estimate_u_using_random_sampling(self, **_: object) -> None:
        return None

    def estimate_probability_two_random_records_match(self, **_: object) -> None:
        return None

    def estimate_parameters_using_expectation_maximisation(self, _: object) -> None:
        return None


class FakeMisc:
    def save_model_to_json(self, *_: object, **__: object) -> None:
        return None


class FakeInference:
    def predict(self, **_: object) -> FakeSplinkDataFrame:
        return FakeSplinkDataFrame(pd.DataFrame())


class FakeClustering:
    def cluster_pairwise_predictions_at_threshold(self, *_: object, **__: object) -> FakeSplinkDataFrame:
        return FakeSplinkDataFrame(pd.DataFrame())


class FakeLinker:
    def __init__(self, *_: object, **__: object) -> None:
        self.training = FakeTraining()
        self.misc = FakeMisc()
        self.inference = FakeInference()
        self.clustering = FakeClustering()
        self.visualisations = object()


class PartiallyFailingTraining(FakeTraining):
    def estimate_parameters_using_expectation_maximisation(self, _: object) -> None:
        raise RuntimeError("fixture EM failure")


class PartiallyFailingLinker(FakeLinker):
    def __init__(self, *_: object, **__: object) -> None:
        super().__init__()
        self.training = PartiallyFailingTraining()


def test_run_splink_sets_duckdb_threads(monkeypatch, tmp_path):
    connection = FakeConnection()
    monkeypatch.setattr(model, "duckdb", FakeDuckDBModule(connection))
    monkeypatch.setattr(model, "DuckDBAPI", FakeDuckDBAPI)
    monkeypatch.setattr(model, "Linker", FakeLinker)

    model.run_splink(
        pd.DataFrame({"unique_id": ["SRC_1"]}),
        {
            "runtime": {"duckdb_threads": 1},
            "training": {
                "estimate_u_using_random_sampling": False,
                "estimate_probability_two_random_records_match": False,
                "em_training_blocking_rules": [],
            },
        },
        tmp_path,
    )

    assert connection.executed == ["SET threads = 1"]


def test_run_splink_fails_when_any_training_step_fails(monkeypatch, tmp_path):
    connection = FakeConnection()
    monkeypatch.setattr(model, "duckdb", FakeDuckDBModule(connection))
    monkeypatch.setattr(model, "DuckDBAPI", FakeDuckDBAPI)
    monkeypatch.setattr(model, "Linker", PartiallyFailingLinker)

    with pytest.raises(RuntimeError, match="did not complete reproducibly"):
        model.run_splink(
            pd.DataFrame({"unique_id": ["SRC_1"]}),
            {
                "runtime": {"duckdb_threads": 1},
                "training": {
                    "estimate_u_using_random_sampling": True,
                    "estimate_probability_two_random_records_match": False,
                    "random_seed": 42,
                    "em_training_blocking_rules": [["unique_id"]],
                },
            },
            tmp_path,
        )
