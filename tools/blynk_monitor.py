"""Read Blynk telemetry over HTTPS without disconnecting the gateway's MQTT client."""
import argparse
import csv
import json
import os
import re
import time
import urllib.parse
import urllib.request


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--server', default=os.getenv('BLYNK_SERVER', 'blynk.cloud'))
    parser.add_argument('--csv')
    args = parser.parse_args()
    token = os.getenv('BLYNK_AUTH_TOKEN', '').strip()
    if not token or not re.fullmatch(r'(?:[a-z0-9-]+\.)?blynk\.cloud', args.server):
        parser.error('Set BLYNK_AUTH_TOKEN and a valid BLYNK_SERVER (e.g. sgp1.blynk.cloud)')
    url = f'https://{args.server}/external/api/get?' + urllib.parse.urlencode({'token': token, 'v0': ''})
    previous = None
    writer = None
    output = open(args.csv, 'a', newline='', encoding='utf-8') if args.csv else None
    try:
        while True:
            try:
                with urllib.request.urlopen(url, timeout=8) as response:
                    payload = json.load(response)
                # A single-pin request returns the stored string directly.
                if isinstance(payload, dict):
                    payload = payload.get('v0', '')
                if payload and payload != previous:
                    data = json.loads(payload)
                    data = data.get('data', data)
                    row = {'received_at_ms': int(time.time() * 1000), **data}
                    print(json.dumps(row, ensure_ascii=False), flush=True)
                    if output:
                        if writer is None:
                            writer = csv.DictWriter(output, fieldnames=list(row), extrasaction='ignore')
                            if output.tell() == 0:
                                writer.writeheader()
                        writer.writerow(row)
                        output.flush()
                    previous = payload
            except Exception as error:
                # URL contains the token: never include it in error output.
                print(f'Blynk read failed ({type(error).__name__}); check server/token/datastreams', flush=True)
            time.sleep(3)
    except KeyboardInterrupt:
        pass
    finally:
        if output:
            output.close()


if __name__ == '__main__':
    main()
