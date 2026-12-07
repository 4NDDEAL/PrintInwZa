"""Summarize a Smart Fridge Guard CSV using only the Python standard library."""
import argparse
import csv
from datetime import datetime, timedelta, timezone
import math
from statistics import mean

THAI = timezone(timedelta(hours=7))
COLUMNS = "t_air t_food room_t room_h rssi latency_ms pdr_a pdr_b".split()


def number(value):
    try:
        result = float(value)
        return result if math.isfinite(result) else None
    except (TypeError, ValueError):
        return None


def read_rows(path):
    with open(path, encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source)
        if not reader.fieldnames or "received_iso" not in reader.fieldnames:
            raise ValueError("CSV ต้องมีคอลัมน์ received_iso")
        rows = []
        for line, row in enumerate(reader, 2):
            try:
                stamp = datetime.fromisoformat(row["received_iso"].replace("Z", "+00:00"))
                if stamp.tzinfo is None:
                    raise ValueError("ต้องระบุ timezone")
            except (ValueError, AttributeError) as error:
                raise ValueError(f"เวลาไม่ถูกต้องที่แถว {line}: {error}") from error
            rows.append((stamp, row, (number(row.get("latency_ms")) or 0) > 60000))
    return sorted(rows, key=lambda item: item[0])


def summarize(rows):
    fmt = lambda stamp: stamp.astimezone(THAI).strftime("%Y-%m-%d %H:%M:%S")
    count = len(rows)
    print(f"จำนวนแถว: {count:,}")
    if not rows:
        print("ไม่มีข้อมูล")
        return
    print(f"ช่วงเวลาไทย (UTC+7): {fmt(rows[0][0])} ถึง {fmt(rows[-1][0])}")
    print(f"ความยาวรวม: {rows[-1][0] - rows[0][0]}")
    stale = sum(row[2] for row in rows)
    print(f"แถวที่ค้าง (latency_ms > 60000): {stale:,} ({stale / count:.2%})")
    pairs = list(zip(rows, rows[1:]))
    gaps = [(a[0], b[0]) for a, b in pairs if (b[0] - a[0]).total_seconds() > 90]
    print(f"ข้อมูลขาด (> 90 วินาที): {len(gaps)} ช่วง; ยาวที่สุดไม่เกิน 5 ช่วง:")
    for start, end in sorted(gaps, key=lambda gap: gap[1] - gap[0], reverse=True)[:5]:
        print(f"  {fmt(start)} -> {fmt(end)}: {end - start}")
    good = [row for _, row, stale in rows if not stale]
    print(f"สถิติจาก {len(good):,} แถวที่ไม่ค้าง (ว่าง/อ่านไม่ได้ไม่นับใน min/mean/max)")
    print(f"{'column':<12} {'min':>12} {'mean':>12} {'max':>12} {'%ว่าง':>9}")
    for column in COLUMNS:
        values = [n for row in good if (n := number(row.get(column))) is not None]
        stats = [f"{fn(values):.3f}" for fn in (min, mean, max)] if values else ['N/A'] * 3
        missing = f"{100 * (len(good) - len(values)) / len(good):.2f}" if good else 'N/A'
        print(f"{column:<12} {stats[0]:>12} {stats[1]:>12} {stats[2]:>12} {missing:>9}")
    openings, open_seconds = 0, 0.0
    for a, b in pairs:
        seconds = (b[0] - a[0]).total_seconds()
        left, right = number(a[1].get('door')), number(b[1].get('door'))
        if a[2] or b[2] or seconds > 90 or left not in (0, 1) or right not in (0, 1):
            continue
        openings += int(left == 0 and right == 1)
        if left == 1:
            open_seconds += seconds
    print(f"เปิดประตู (0 -> 1 ที่สังเกตได้): {openings} ครั้ง")
    print(f"รวมเวลาเปิดประตูโดยประมาณ: {open_seconds:.1f} วินาที ({open_seconds / 60:.2f} นาที)")
    print("ประตู: ใช้สถานะแถวก่อนจนถึงแถวถัดไป; ไม่นับข้ามช่วงขาด/แถวค้าง/ค่าว่าง")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv_file")
    args = parser.parse_args()
    try:
        summarize(read_rows(args.csv_file))
    except (OSError, ValueError, csv.Error) as error:
        parser.exit(1, f"Error: {error}\n")


if __name__ == "__main__":
    main()
