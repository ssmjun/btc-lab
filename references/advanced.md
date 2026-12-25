# 비트코인 심화 분석

저장소 최상위 폴더에서 실행한다. 숫자를 나열하기보다 **가격이 보여 준 변화, 그 해석을 약화하는 증거, 다음에 확인할 조건**을 짧게 연결한다.

## 가격과 미결제약정을 함께 보는 루틴

```bash
python3 -B scripts/analyze.py --market perp --tf 1h
python3 -B scripts/flows.py
```

1. 원래 요청한 현물 또는 선물 차트부터 해석한다. 파생상품 자료는 [바이낸스 BTCUSDT 무기한](https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/market-data) 기준이다. 원화 차트라면 별도 참고로 표시한다.
2. 각 출처의 `asof_kst`와 `stale`을 확인한다. 오류, 누락, 지연은 '확인 불가'로 남긴다. 현재 OI·마크 가격은 2분, 시간별 OI는 75분, 정산 내역은 9시간, 네트워크 응답은 5분(채굴은 1시간)을 넘기면 최신 근거에서 제외한다. 과거 차트에는 현재 수치를 대입하지 않는다.
3. `oi_now.btc`는 조회 시점의 미결제약정이다. 변화율은 `oi_hourly`의 **BTC 수량**을 쓴다. `contiguous`가 참이고 `asof_kst`가 선물 1시간봉의 마지막 마감 시각과 같을 때만 `change_1h_pct`와 종가 변동률을 짝짓는다. 예를 들어 14시 OI는 13시 OI와, 14시 마감 종가는 13시 마감 종가와 비교한다. 24시간도 동일한 양 끝점의 종가가 필요하다. 시점이 다르면 따로 설명한다.
4. 가격 상승과 OI 증가가 겹치면 반등에 신규 계약이 늘었다고 설명한다. 가격 상승과 OI 감소는 숏 정리 가능성, 가격 하락과 OI 감소는 롱 정리 가능성, 가격 하락과 OI 증가는 하락 중 포지션 확대를 검토한다. 각 계약에는 양쪽이 있으므로 어느 쪽이 주도했는지나 강제청산 여부는 단정하지 않는다.
5. `funding_settled.last_pct`는 최근 정산된 비율이다. 최근 10회는 `kst_pct`, 거래소 표시율은 `mark.quoted_funding_pct`, 다음 정산 시각은 `next_funding_kst`다. 이미 % 단위다. 양수면 롱이, 음수면 숏이 지불한다. 다음 정산액은 아직 변할 수 있다. `basis_pct`는 마크 가격과 지수 가격의 괴리율이다.

## 청산맵과 네트워크

- **가상 청산 구간**은 최신 마크 가격을 진입가로 가정한다. 특정 가격만 계산할 때는 `python3 -B scripts/flows.py --offline --entry 50000 --mmr-pct 0.5`처럼 입력한다. 예시 가격은 USDT다. 격리 증거금, 10·25·50·100배, 가정 유지증거금률 0.5%를 적용한다. 진입가 E, 배율 L, 유지증거금률 m(소수)일 때 롱은 E×(1−1/L)/(1−m), 숏은 E×(1+1/L)/(1+m)이다. [증거금 구간별 차이](https://www.binance.com/en/support/faq/detail/360033162192), 추가 담보, 공제액, 수수료와 펀딩을 생략한다. 실제 보유량, 개인 청산가, 청산이 몰린 가격으로 해석하지 않는다.
- **관측된 청산**은 대시보드에서 연결 중 수신한 [바이낸스 청산 주문 표본](https://github.com/binance/binance-connector-python/blob/master/clients/derivatives_trading_usds_futures/src/binance_sdk_derivatives_trading_usds_futures/websocket_streams/websocket_streams.py)이다. `forceOrder`는 종목별 매 1초 구간에서 가장 큰 청산 주문 하나만 보낸다. 관측 범위를 명시하고 시장 전체 합계로 확대하지 않는다. 연결 끊김과 미수신은 구분한다. 스크립트 단독 실행에는 이 표본이 없다.
- [mempool.space](https://mempool.space/docs/api/rest)의 `blocks`는 확정 거래, `mempool`은 미확정 대기량, `fees`는 예상 수수료(sat/vB), `mining`은 해시레이트와 난이도다. 최신 블록의 기록 시각은 `tip_kst`이고 HTTP 응답 시각은 `asof_kst`다. 대기량과 수수료로 혼잡도를 설명하며 거래소 순유입이나 매매 방향을 추정하지 않는다.

## 백테스트

```bash
python3 -B scripts/backtest.py --market spot --tf 4h --strategy breakout --fee 5 --slip 2
python3 -B scripts/backtest.py --market spot --tf 4h --strategy ema --oos
```

- 기본은 바이낸스 현물 4시간봉이다. 다른 시장은 `--market perp` 또는 `--market upbit`, 파일은 `--csv "경로"`와 실제 봉 주기를 사용한다. `--full`로 거래 목록과 수익률 경로를 확인한다.
- `breakout`은 직전 20봉 고가를 종가로 넘으면 진입하고 직전 10봉 저가를 종가로 밑돌면 정리한다. `ema`는 EMA20이 EMA50보다 높을 때만 보유한다. 모두 전액 1배 롱 또는 현금이다. 마감 후 다음 시가로 체결하고 마지막 보유분은 마지막 종가에 정산한다.
- 최초 21봉 또는 50봉은 지표 준비에 쓴다. `--oos`는 앞 70%를 준비에 사용하고 뒤 약 30%에서 현금으로 시작한다. 전략끼리 비교하려면 동일한 시장·자료·비용·평가 기간으로 두 전략에 모두 `--oos`를 적용한다. 같은 평가 구간을 보고 조건을 조정했다면 독립 검증이라고 부르지 않는다.
- 기본 편도 수수료 5bp와 슬리피지 2bp를 매수·매도에 각각 반영한다. 1bp는 0.01%다. 무기한 선물은 보유 중 정산된 펀딩을 수량과 당시 표시가격에 맞춰 합산한다. fundingMissing과 holdFunding.fundingMissing이 하나라도 양수이면 누락 규모와 한계를 밝힌다. 강제청산, 세금, 금리는 제외한다. OI·온체인 조건은 전략에 들어 있지 않다.
- 시장, 평가 기간(KST), 봉 수, 가정 비용과 함께 순수익률 `ret`, 같은 기간 단순 보유 `hold`, 종가 기준 최대 낙폭 `mdd`, 거래 수 `count`, 승률 `win`을 제시한다. 거래가 없으면 승률은 산출 불가다. 표본이 적거나 자료가 오래되면 그 한계를 먼저 밝힌다.
