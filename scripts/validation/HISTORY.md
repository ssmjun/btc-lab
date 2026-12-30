# BTC·ETH 선물 검증용 원자료

Node.js 20 이상과 Python 3.10 이상에서 다음 명령으로 자료를 생성할 수 있습니다. 외부 패키지는 필요하지 않습니다.

```sh
node fetch-history.cjs all cache
python3 prepare-history.py --cache cache --output . --require-archives
node fetch-long.cjs .
```

이전 원본을 재사용하려면 같은 캐시 경로에서 실행합니다. 수집 실패 시 같은 명령을 다시 실행하면 누락된 파일을 다시 요청합니다. 가격 ZIP은 거래소의 공개 SHA-256 체크섬으로 대조합니다. OI ZIP은 압축 해제 시 CRC를 검사하며 개별 원본의 SHA-256은 `*.sources.json`에 기록합니다. 출력 해시와 관측 수는 `*.audit.json`에 기록됩니다. 거래소가 과거 원본을 수정하면 다시 생성한 해시가 달라질 수 있습니다.

- Binance USDⓈ-M 무기한 BTCUSDT·ETHUSDT의 15분봉은 UTC 2021-11-01부터 2026-12-29까지입니다. [Binance 공개 아카이브](https://data.binance.vision/?prefix=data/futures/um/monthly/klines/)의 월별 파일과 2026년 12월 REST 일부분을 연결합니다.
- `BTCUSDT.json`과 `ETHUSDT.json`의 `bars`는 [시작 시각(ms), 시가, 고가, 저가, 종가, 거래량, 테이커 매수 체결량] 순입니다. 수량은 기초 자산 단위입니다.
- `oi`는 [관측 시각(ms), 미결제약정 수량] 순입니다. [일별 지표 아카이브](https://data.binance.vision/?prefix=data/futures/um/daily/metrics/)의 5분 스냅샷 중 15분 경계와 정확히 일치하는 양수만 사용합니다. 누락값을 채우지 않습니다. `hourlyPairs`는 관측 시각과 정확히 한 시간 전 데이터가 모두 있는 시점의 수입니다. 봉 마감 판단에는 그 시점까지의 값만 사용합니다.
- 2021년 11월 ETHUSDT OI 파일 30개는 재시도해도 HTTP 404를 반환해 기본 수집 대상에서 제외했습니다. `RETRY_UNAVAILABLE=1 node fetch-history.cjs oi cache`로 다시 확인할 수 있습니다. 두 종목 모두 가격 180,960개를 확인했으며 OI 유효 관측은 BTC 180,779개, ETH 178,000개입니다.
- `*-1d.json`과 `*-1w.json`은 [Binance USDⓈ-M REST](https://fapi.binance.com/fapi/v1/klines)에서 상장 후 제공하는 각 주기의 봉을 직접 가져옵니다. 포맷은 `bars`와 같습니다. 상장 첫 주는 부분 주봉일 수 있습니다. 2026-12-30 00:00 UTC에 아직 마감 전인 주봉은 제외했습니다.
- 15분봉과 일봉·주봉의 공통 기간에서 종목별 1,885일과 269주의 시가·고가·저가·종가는 일치했습니다. 거래량과 테이커 체결량은 BTC 7일·7주, ETH 6일·6주에서 합산값과 달랐습니다. 원주기별 거래소 제공값을 유지합니다.
