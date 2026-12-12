"""Bronze, silver and gold layers on DuckDB and Parquet.

bronze  raw feed rows, exactly as fetched, plus fetch time and data mode
silver  cleaned rows in an OCSF shaped schema (Network Activity 4001, Vulnerability Finding 2002)
gold    small, ready to serve aggregates that the 3D view reads as JSON
"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path

import duckdb
import polars as pl

from .config import LAKE_DIR, REFERENCE_DIR


class Lake:
    def __init__(self, root: Path = LAKE_DIR, geo_csv: Path | None = None) -> None:
        self.root = root
        self.con = duckdb.connect()
        self.con.execute(
            "CREATE TABLE countries AS SELECT * FROM read_csv_auto(?, header=true)",
            [str(REFERENCE_DIR / "countries.csv")],
        )
        if geo_csv is not None:
            self.con.execute(
                "CREATE TABLE geo AS SELECT column0::UBIGINT AS ip_start, column1::UBIGINT AS ip_end, "
                "column2 AS iso2 FROM read_csv(?, header=false) ORDER BY ip_start",
                [str(geo_csv)],
            )

    # ---------- bronze ----------
    def write_bronze(self, feed: str, rows: list[dict], fetched_at: datetime, mode: str) -> Path:
        hour = fetched_at.strftime("%Y%m%d%H%M")
        path = self.root / "bronze" / feed / f"ingest_hour={hour}" / "part.parquet"
        path.parent.mkdir(parents=True, exist_ok=True)
        df = pl.DataFrame(rows) if rows else pl.DataFrame({"_empty": []})
        df = df.with_columns(
            pl.lit(fetched_at.isoformat()).alias("_fetched_at"), pl.lit(mode).alias("_data_mode")
        )
        df.write_parquet(path)
        return path

    # ---------- silver ----------
    def build_network_activity(self, bronze_path: Path) -> pl.DataFrame:
        """Attack sources -> OCSF Network Activity, enriched with DB-IP country."""
        sql = """
        WITH src AS (
            SELECT ip, attacks, targets, category, categories, techniques, feed, _fetched_at, _data_mode,
                   (split_part(ip,'.',1)::UBIGINT << 24) + (split_part(ip,'.',2)::UBIGINT << 16)
                 + (split_part(ip,'.',3)::UBIGINT << 8) + split_part(ip,'.',4)::UBIGINT AS ip_num
            FROM read_parquet(?)
        ), located AS (
            SELECT s.*, CASE WHEN s.ip_num <= g.ip_end THEN g.iso2 END AS iso2
            FROM src s ASOF LEFT JOIN geo g ON s.ip_num >= g.ip_start
        )
        SELECT
            _fetched_at::TIMESTAMP AS time,
            4001 AS class_uid, 'Network Activity' AS class_name, 4 AS category_uid,
            6 AS activity_id, 'Traffic' AS activity_name,
            ip AS src_ip, coalesce(l.iso2, 'ZZ') AS src_country,
            c.name AS src_country_name, c.lat AS src_lat, c.lng AS src_lng, c.continent AS src_continent,
            attacks AS count, targets AS dst_count,
            category AS finding_category, coalesce(categories, category) AS finding_categories,
            techniques AS attack_techniques, feed AS metadata_feed,
            CASE WHEN attacks >= 4 THEN 4 WHEN attacks >= 3 THEN 3 WHEN attacks >= 2 THEN 2 ELSE 1 END
                AS severity_id,
            'Open blocklists' AS metadata_product,
            _data_mode AS data_mode
        FROM located l LEFT JOIN countries c ON c.iso2 = l.iso2
        """
        return pl.from_arrow(self.con.sql(sql, params=[str(bronze_path)]).to_arrow_table())

    def build_vulnerability_findings(self, bronze_path: Path) -> pl.DataFrame:
        sql = """
        SELECT 2002 AS class_uid, 'Vulnerability Finding' AS class_name, 2 AS category_uid,
               cve, vendor, product, name AS title, date_added::DATE AS date_added,
               due_date::DATE AS due_date, ransomware, description,
               CASE WHEN ransomware THEN 5 ELSE 4 END AS severity_id,
               'CISA KEV' AS metadata_product
        FROM read_parquet(?)
        """
        return pl.from_arrow(self.con.sql(sql, params=[str(bronze_path)]).to_arrow_table())

    def write_silver(self, name: str, df: pl.DataFrame, fetched_at: datetime) -> Path:
        hour = fetched_at.strftime("%Y%m%d%H%M")
        path = self.root / "silver" / name / f"ingest_hour={hour}" / "part.parquet"
        path.parent.mkdir(parents=True, exist_ok=True)
        df.write_parquet(path)
        return path

    def write_gold(self, name: str, df: pl.DataFrame) -> Path:
        path = self.root / "gold" / f"{name}.parquet"
        path.parent.mkdir(parents=True, exist_ok=True)
        df.write_parquet(path)
        return path

    def counts(self) -> dict[str, int]:
        out = {}
        for layer in ("bronze", "silver", "gold"):
            files = list((self.root / layer).rglob("*.parquet"))
            out[layer] = (
                self.con.execute(
                    "SELECT count(*) FROM read_parquet(?, union_by_name=true)", [[str(f) for f in files]]
                ).fetchone()[0]
                if files
                else 0
            )
        return out
