#!/usr/bin/env python3
"""
LEGACY NETPIE tool (not for current Blynk firmware). Use tools/blynk_monitor.py.
Smart Fridge Guard — NETPIE2020 MQTT Monitor, Metrics Logger & Simulator

Requires Python 3.10+ and paho-mqtt 2.x.
IMPORTANT: Use a SEPARATE NETPIE device ("dashboard-viewer"), NEVER the
gateway's credentials ("fridge-gw") — connecting with the same Client ID will
kick the gateway offline!

Topic notes (verify against docs.netpie.io):
  - Gateway publishes shadow updates to: @shadow/data/update
  - Device shadow change notifications: @shadow/data/updated (for own shadow)
    and/or forwarded msg topic @msg/fridge/# (events, replay, etc.)
  - Commands are published to: @msg/fridge/cmd
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import os
import signal
import ssl
import statistics
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import Any

import paho.mqtt.client as mqtt
from dotenv import load_dotenv

try:
    import colorama

    colorama.just_fix_windows_console()
except ImportError:
    pass

NETPIE_HOST = "mqtt.netpie.io"
NETPIE_PORT = 8883

# ANSI colours
RESET = "\033[0m"
BOLD = "\033[1m"
RED = "\033[91m"
GREEN = "\033[92m"
YELLOW = "\033[93m"
BLUE = "\033[94m"
CYAN = "\033[96m"
DIM = "\033[2m"

CSV_FIELDS = [
    "rx_iso",
    "rx_ms",
    "topic",
    "latency_ms",
    "t_air",
    "t_food",
    "light",
    "door",
    "door_open_s",
    "vib",
    "comp",
    "fan",
    "room_t",
    "room_h",
    "pir",
    "pred_recovery_s",
    "anomaly",
    "alert",
    "seq_a",
    "seq_b",
    "age_a_s",
    "age_b_s",
    "tx_fail_a",
    "tx_fail_b",
    "pdr_a",
    "pdr_b",
    "buf",
    "rssi",
    "uptime_s",
    "fw",
    "ts",
]


def load_credentials() -> tuple[str, str, str]:
    # Search .env in CWD, tools/, or repo root
    for candidate in (
        Path.cwd() / ".env",
        Path(__file__).resolve().parent / ".env",
        Path(__file__).resolve().parent.parent / ".env",
    ):
        if candidate.is_file():
            load_dotenv(candidate)
            break
    else:
        load_dotenv()

    client_id = os.getenv("NETPIE_CLIENT_ID", "").strip()
    token = os.getenv("NETPIE_TOKEN", "").strip()
    secret = os.getenv("NETPIE_SECRET", "").strip()
    if not client_id or not token or not secret:
        print(
            f"{RED}Missing NETPIE_CLIENT_ID / NETPIE_TOKEN / NETPIE_SECRET in environment or .env.{RESET}",
            file=sys.stderr,
        )
        print(
            "Copy tools/.env.example to .env and fill credentials for the 'dashboard-viewer' device.",
            file=sys.stderr,
        )
        sys.exit(2)
    return client_id, token, secret


def build_mqtt_client(client_id: str, token: str, secret: str) -> mqtt.Client:
    client = mqtt.Client(
        callback_api_version=mqtt.CallbackAPIVersion.VERSION2,
        client_id=client_id,
        protocol=mqtt.MQTTv311,
    )
    client.username_pw_set(username=token, password=secret)
    tls_ctx = ssl.create_default_context()
    client.tls_set_context(tls_ctx)
    return client


def extract_shadow_data(payload_obj: dict[str, Any]) -> dict[str, Any]:
    if "data" in payload_obj and isinstance(payload_obj["data"], dict):
        return payload_obj["data"]
    return payload_obj


def fmt_temp(v: Any) -> str:
    if v is None:
        return "null"
    try:
        return f"{float(v):.2f}°C"
    except (TypeError, ValueError):
        return str(v)


def print_shadow_line(
    topic: str,
    data: dict[str, Any],
    latency_ms: int | None,
    simulated: bool = False,
) -> None:
    now_str = datetime.now().strftime("%H:%M:%S.%f")[:-3]
    door = int(data.get("door", 0) or 0)
    comp = int(data.get("comp", 0) or 0)
    fan = int(data.get("fan", 0) or 0)
    alert = str(data.get("alert", "") or "")

    door_txt = f"{RED}{BOLD}DOOR:OPEN({data.get('door_open_s', 0)}s){RESET}" if door else f"{GREEN}door:closed{RESET}"
    comp_txt = f"{GREEN}comp:ON{RESET}" if comp else f"{DIM}comp:off{RESET}"
    fan_txt = f"{CYAN}fan:ON{RESET}" if fan else f"{DIM}fan:off{RESET}"
    lat_txt = f"{YELLOW}lat={latency_ms}ms{RESET}" if latency_ms is not None else f"{DIM}lat=n/a{RESET}"
    sim_tag = f"{YELLOW}[SIMULATED]{RESET} " if simulated else ""
    alert_tag = f" {RED}{BOLD}ALERT={alert}{RESET}" if alert else ""

    print(
        f"{DIM}[{now_str}]{RESET} {sim_tag}"
        f"food={CYAN}{fmt_temp(data.get('t_food'))}{RESET} "
        f"air={fmt_temp(data.get('t_air'))} | "
        f"{door_txt} {comp_txt} {fan_txt} | "
        f"seq(A={data.get('seq_a', '-')},B={data.get('seq_b', '-')}) "
        f"pdr({data.get('pdr_a', '-')}%/{data.get('pdr_b', '-')}%) "
        f"{lat_txt}{alert_tag}"
    )


class MonitorState:
    def __init__(self, csv_path: str | None, print_stats: bool) -> None:
        self.latencies: list[int] = []
        self.msg_count = 0
        self.print_stats = print_stats
        self.csv_file = None
        self.csv_writer = None
        if csv_path:
            is_new = not Path(csv_path).exists() or Path(csv_path).stat().st_size == 0
            self.csv_file = open(csv_path, "a", newline="", encoding="utf-8")
            self.csv_writer = csv.DictWriter(self.csv_file, fieldnames=CSV_FIELDS)
            if is_new:
                self.csv_writer.writeheader()

    def record(self, topic: str, data: dict[str, Any], rx_ms: int, latency_ms: int | None) -> None:
        self.msg_count += 1
        if latency_ms is not None and latency_ms >= 0:
            self.latencies.append(latency_ms)

        if self.csv_writer and self.csv_file:
            row = {k: data.get(k, "") for k in CSV_FIELDS}
            row["rx_iso"] = datetime.now().isoformat(timespec="milliseconds")
            row["rx_ms"] = rx_ms
            row["topic"] = topic
            row["latency_ms"] = latency_ms if latency_ms is not None else ""
            self.csv_writer.writerow(row)
            self.csv_file.flush()

    def close(self) -> None:
        if self.csv_file:
            self.csv_file.close()
        if self.print_stats:
            print(f"\n{BOLD}--- Session Metrics Summary ---{RESET}")
            print(f"Messages logged : {self.msg_count}")
            if self.latencies:
                print(
                    f"Latency (ms)    : mean={statistics.mean(self.latencies):.1f} "
                    f"min={min(self.latencies)} max={max(self.latencies)} "
                    f"(n={len(self.latencies)})"
                )
            else:
                print("Latency (ms)    : no valid ts samples received")


def run_cmd(args: argparse.Namespace) -> int:
    try:
        json.loads(args.cmd)
    except json.JSONDecodeError as exc:
        print(f"{RED}Invalid JSON for --cmd: {exc}{RESET}", file=sys.stderr)
        return 2

    client_id, token, secret = load_credentials()
    client = build_mqtt_client(client_id, token, secret)
    connected_flag = {"ok": False}

    def on_connect(c: mqtt.Client, userdata: Any, flags: Any, rc: Any, props: Any = None) -> None:
        if rc == 0:
            connected_flag["ok"] = True
        else:
            print(f"{RED}Connect failed rc={rc}{RESET}", file=sys.stderr)

    client.on_connect = on_connect
    client.connect(NETPIE_HOST, NETPIE_PORT, keepalive=30)
    client.loop_start()

    deadline = time.time() + 10.0
    while not connected_flag["ok"] and time.time() < deadline:
        time.sleep(0.05)

    if not connected_flag["ok"]:
        print(f"{RED}Timed out connecting to {NETPIE_HOST}:{NETPIE_PORT}{RESET}", file=sys.stderr)
        client.loop_stop()
        return 1

    info = client.publish("@msg/fridge/cmd", args.cmd, qos=1)
    info.wait_for_publish(timeout=5.0)
    print(f"{GREEN}Published to @msg/fridge/cmd:{RESET} {args.cmd}")
    client.loop_stop()
    client.disconnect()
    return 0


def generate_sim_shadow(step: int, start_time: float) -> dict[str, Any]:
    elapsed = int(time.time() - start_time)
    cycle_pos = elapsed % 26  # door opens for 6 s every 20 s
    door = 1 if cycle_pos >= 20 else 0
    door_open_s = (cycle_pos - 20) if door else 0
    comp = 0 if (elapsed % 60) >= 45 else 1
    fan = 1 if door == 0 and (cycle_pos < 5) else 0

    t_air = round(4.6 + (1.8 if door else 0.0) + 0.35 * math.sin(step * 0.25), 2)
    t_food = round(5.0 + (0.4 if door else 0.0) + 0.12 * math.sin(step * 0.1), 2)
    vib = round(0.018 + 0.003 * math.sin(step * 0.7) if comp else 0.002, 3)

    return {
        "t_air": t_air,
        "t_food": t_food,
        "light": door,
        "door": door,
        "door_open_s": door_open_s,
        "vib": vib,
        "comp": comp,
        "fan": fan,
        "room_t": 29.5,
        "room_h": 61.0,
        "pir": 1 if door else 0,
        "pred_recovery_s": -1,
        "anomaly": 0,
        "alert": "DOOR_LEFT_OPEN" if door_open_s > 4 else "",
        "seq_a": 100 + step,
        "seq_b": 200 + step * 2,
        "age_a_s": 1,
        "age_b_s": 0,
        "tx_fail_a": 0,
        "tx_fail_b": 0,
        "pdr_a": 99.8,
        "pdr_b": 100.0,
        "buf": 0,
        "rssi": -54,
        "uptime_s": elapsed,
        "fw": "gw-0.1.0-sim",
        "ts": int(time.time() * 1000),
    }


def run_simulate(args: argparse.Namespace) -> int:
    state = MonitorState(args.csv, args.stats)
    client: mqtt.Client | None = None

    if not args.offline:
        client_id, token, secret = load_credentials()
        client = build_mqtt_client(client_id, token, secret)
        client.connect(NETPIE_HOST, NETPIE_PORT, keepalive=30)
        client.loop_start()
        print(f"{YELLOW}SIMULATE mode publishing to NETPIE {NETPIE_HOST}:{NETPIE_PORT} every 2 s...{RESET}")
    else:
        print(f"{YELLOW}SIMULATE (offline dry-run) mode every 2 s...{RESET}")

    stop = {"flag": False}

    def handle_sig(signum: int, frame: Any) -> None:
        stop["flag"] = True

    signal.signal(signal.SIGINT, handle_sig)
    signal.signal(signal.SIGTERM, handle_sig)

    start_time = time.time()
    step = 0
    try:
        while not stop["flag"]:
            data = generate_sim_shadow(step, start_time)
            payload = json.dumps({"data": data})
            rx_ms = int(time.time() * 1000)
            lat = rx_ms - int(data["ts"])

            if client is not None:
                client.publish("@shadow/data/update", payload)

            print_shadow_line("@shadow/data/update", data, lat, simulated=True)
            state.record("@shadow/data/update", data, rx_ms, lat)

            step += 1
            if args.count and step >= args.count:
                break
            time.sleep(2.0)
    finally:
        if client is not None:
            client.loop_stop()
            client.disconnect()
        state.close()
    return 0


def run_monitor(args: argparse.Namespace) -> int:
    client_id, token, secret = load_credentials()
    client = build_mqtt_client(client_id, token, secret)
    state = MonitorState(args.csv, args.stats)

    def on_connect(c: mqtt.Client, userdata: Any, flags: Any, rc: Any, props: Any = None) -> None:
        if rc == 0:
            print(f"{GREEN}Connected to {NETPIE_HOST}:{NETPIE_PORT} as {client_id}{RESET}")
            # verify: @shadow/data/updated notifies for own shadow; @msg/fridge/# receives events/replays
            c.subscribe([("@msg/fridge/#", 0), ("@shadow/data/updated", 0), ("@private/#", 0)])
        else:
            print(f"{RED}MQTT connect error rc={rc}{RESET}", file=sys.stderr)

    def on_message(c: mqtt.Client, userdata: Any, msg: mqtt.MQTTMessage) -> None:
        rx_ms = int(time.time() * 1000)
        raw_str = msg.payload.decode("utf-8", errors="replace")
        try:
            obj = json.loads(raw_str)
        except json.JSONDecodeError:
            print(f"{DIM}[{datetime.now():%H:%M:%S}] {msg.topic}: {raw_str}{RESET}")
            return

        if msg.topic == "@msg/fridge/event":
            ev = obj.get("ev", "?")
            ts_val = obj.get("ts")
            lat = (rx_ms - int(ts_val)) if ts_val else None
            print(f"{YELLOW}{BOLD}[EVENT {msg.topic}]{RESET} {raw_str} (lat={lat}ms)")
            if ev == "recovery_log" and args.episodes_csv:
                ep_path = Path(args.episodes_csv)
                ep_fields = [
                    "t_air", "t_food", "room_t", "room_h",
                    "door_open_s", "comp", "fan", "fan_dur_s", "recovery_s", "ts",
                ]
                is_new = not ep_path.exists() or ep_path.stat().st_size == 0
                with open(ep_path, "a", newline="", encoding="utf-8") as f:
                    w = csv.DictWriter(f, fieldnames=ep_fields)
                    if is_new:
                        w.writeheader()
                    w.writerow({k: obj.get(k, "") for k in ep_fields})
            return

        data = extract_shadow_data(obj)
        ts_val = data.get("ts")
        lat: int | None = None
        if isinstance(ts_val, (int, float)) and ts_val > 1_000_000_000_000:
            lat = rx_ms - int(ts_val)

        print_shadow_line(msg.topic, data, lat, simulated=False)
        state.record(msg.topic, data, rx_ms, lat)

    client.on_connect = on_connect
    client.on_message = on_message
    client.connect(NETPIE_HOST, NETPIE_PORT, keepalive=30)

    stop = {"flag": False}

    def handle_sig(signum: int, frame: Any) -> None:
        stop["flag"] = True

    signal.signal(signal.SIGINT, handle_sig)
    signal.signal(signal.SIGTERM, handle_sig)

    client.loop_start()
    try:
        while not stop["flag"]:
            time.sleep(0.2)
    finally:
        client.loop_stop()
        client.disconnect()
        state.close()
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Smart Fridge Guard — NETPIE2020 MQTT Monitor, Metrics & Simulator"
    )
    parser.add_argument("--csv", metavar="FILE", help="Append received shadow updates to CSV")
    parser.add_argument("--episodes-csv", metavar="FILE", help="Append recovery_log events to episodes CSV")
    parser.add_argument("--stats", action="store_true", help="Print latency mean/min/max on exit")
    parser.add_argument(
        "--simulate",
        action="store_true",
        help="Publish simulated contract shadow packets every 2 s (for dashboard testing)",
    )
    parser.add_argument(
        "--offline",
        action="store_true",
        help="With --simulate: run locally without connecting to NETPIE",
    )
    parser.add_argument(
        "--count",
        type=int,
        default=0,
        help="With --simulate: stop after N packets (0 = run until Ctrl+C)",
    )
    parser.add_argument(
        "--cmd",
        metavar="JSON",
        help='Publish one command JSON to @msg/fridge/cmd and exit (e.g. \'{"fan":1,"duration_s":30}\')',
    )
    args = parser.parse_args()

    if args.cmd:
        return run_cmd(args)
    if args.simulate:
        return run_simulate(args)
    return run_monitor(args)


if __name__ == "__main__":
    raise SystemExit(main())
