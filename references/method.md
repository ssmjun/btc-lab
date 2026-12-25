# 계산 기준과 복기 방법

## 실시간과 과거 데이터를 구분하기

- 별도 설치 없이 저장소 최상위 폴더에서 Python 3.10 이상으로 실행한다. 공개 시세만 읽는다. 일봉과 주봉의 경계는 거래소가 반환한 시작 시각에 주기를 더해 계산하고, 표시는 한국 시간으로 바꾼다.
- 시장은 `spot`(바이낸스 BTC/USDT 현물), `perp`(바이낸스 BTC/USDT 무기한 계약의 체결가), `upbit`(업비트 원화 현물) 중 하나다. 선물의 표시 가격이나 지수 가격을 체결가와 섞지 않는다.
- `python3 scripts/analyze.py --market upbit --tf 4h`처럼 한 주기를 요청할 수 있다. 거래소별 API 응답은 [바이낸스 현물](https://github.com/binance/binance-spot-api-docs/blob/master/rest-api.md#klinecandlestick-data), [바이낸스 무기한](https://github.com/binance/binance-public-data#usd-m-futures), [업비트 분봉](https://docs.upbit.com/kr/reference/list-candles-minutes), [일봉](https://docs.upbit.com/kr/reference/list-candles-days), [주봉](https://docs.upbit.com/kr/reference/list-candles-weeks)을 참고한다.
- 파일은 `python3 scripts/analyze.py --tf 1h --csv "/path/to/btc.csv"`로 읽는다. 과거 특정 시점까지 보려면 `--as-of 2025-07-10T13:00:00+09:00`을 붙인다. 확실할 때만 시장을 명시한다. 파일명만으로 현물과 선물을 확정하지 않는다.
- UTF-8 CSV의 필수 열은 time, open, high, low, close다. volume은 선택 사항이다. time은 **봉의 시작** 시각이며 Unix 초·밀리초 또는 시차를 포함한 ISO 8601이다. 시차와 시작·종료 기준이 확인되면 별도 사본에서만 열을 바꾼다. 한 파일에 한 시장과 한 주기만 쓴다. 여러 파일로 종합한다면 동일 시장과 분석 기준 시점을 맞춘다.
- `last_closed_kst`는 마지막 봉의 종료 경계, `missing_intervals`는 그 후 분석 기준 시각까지 예상되지만 없는 마감 봉 수다. CSV의 과거 마감은 해당 기간에만 유효하다. `excluded_rows`에는 미완성 봉과 분석 시점 이후 봉이 포함될 수 있다.

## 계산값을 해석하기

- 마지막 80개 이내에서 양옆 두 봉보다 각각 높거나 낮은 지점만 확정 고점·저점으로 센다. 각 두 점이 모두 높아지면 rising, 모두 낮아지면 falling, 엇갈리면 mixed다. 점이 모자라면 insufficient다. 시각은 해당 봉의 **시작**이다. 확정까지 두 봉이 걸리므로 최신 종가가 이전 변곡점을 넘었는지도 별도로 적는다.
- `prior20`은 판단할 마지막 봉을 **제외한** 이전 20개 봉의 최고가와 최저가다. 미리 정해진 범위를 벗어났는지 확인하는 용도다. 가장 가까운 지지·저항은 확인된 변곡점이 더 적합할 수 있다. 각 경계의 근거와 주기를 표시한다. 위아래 두 경계가 같거나 자료가 모자라면 돌파 판단을 보류한다.
- `close_above`, `close_below`는 종가가 경계를 엄격히 넘은 경우다. `upper_wick`, `lower_wick`은 고가나 저가만 경계 밖에 있고 종가는 범위 안이거나 경계와 같다. `both_wicks` 또는 `crossed_both`가 참이면 봉 안의 진행 순서는 알 수 없다. 이 경우 다음 마감을 우선 확인한다. `inside` 자체로 횡보 추세를 단정하지 않는다.
- EMA는 최초 n개 종가의 산술평균에서 시작한다. EMA20의 3봉 전 대비 기울기와 EMA50의 위치를 비교한다. RSI14는 종가 변화의 상승분·하락분, ATR14는 갭을 포함한 실제 변동폭에 Wilder 평균을 적용한다. ATR은 변동폭을 읽는 용도다. 가격이 일정할 때 RSI, 입력이 부족한 지표는 생략한다. 짧은 표본에서는 초기화에 따라 차이가 있다. [RSI 계산법](https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-indicators/relative-strength-index-rsi)과 [ATR 계산법](https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-indicators/average-true-range-atr)을 참고한다.
- 마지막 거래량을 직전 20개 거래량의 중앙값으로 나눈다. 분모가 0이거나 누락값이 있으면 비교하지 않는다. 거래량만으로 방향을 결론짓지 않는다. 지표 간 합산 점수나 검증하지 않은 확률을 제시하지 않는다.

## 지난 판단 복기하기

다음 예시의 가격과 날짜는 임의 값이다. 실제로는 이전 답변의 시장, 기준 봉 마감, 하단, 상단을 그대로 입력한다.

```bash
python3 scripts/analyze.py --market spot --tf 4h --review 2025-07-10T13:00:00+09:00 96000 99000 --csv "/path/to/btc.csv"
```

- 원래 마감이 포함된 최근 구간이라면 CSV 없이 같은 시장으로 조회할 수 있다. 기준 봉이 없으면 임의로 가까운 봉을 대입하지 않는다.
- 먼저 원래 종가의 위치를 밝히고 이후 최대 세 봉의 마감 시각과 종가를 순서대로 기록한다. 경계를 넘은 마감이 처음 나온 때, 다음 봉이 유지했는지 범위로 복귀했는지, 반대편까지 넘어갔는지 구분한다. 추가 거래량 조건을 약속했다면 해당 시각까지의 자료로 따로 확인한다.
- 예를 들어 상단 99,000에서 이후 종가가 99,200 → 98,950 → 98,800이면 첫 봉에 상단을 넘었고 두 번째에 범위로 복귀했다. 3봉째만 보고 처음부터 돌파가 없었다고 쓰지 않는다. 남은 봉이 있다면 `pending`만큼 미확정이다.
- 같은 관찰 기준을 다음 복기에 유지하고, 바꿀 만한 조건이 있다면 다음 분석부터 적용할 후보 한 가지만 제시한다. 3봉은 복기를 위한 기본 관찰 길이다. 수익률이나 전략의 우위를 뜻하지 않는다.

## 분석 방법을 더 확인할 때

| 확인할 부분 | 참고한 공개 스킬 | 이 노트에서 적용할 기준 |
| --- | --- | --- |
| 이미지 판독 | [Technical Analyst](https://github.com/tradermonty/claude-trading-skills/blob/main/skills/technical-analyst/SKILL.md) | 화면에서 확인한 사실과 추정을 구별한다. |
| 시간봉별 역할 | [Binance Signal Engine](https://github.com/eplt/binance-signal-engine/blob/main/SKILL.md) | 상위 흐름, 중간 판단, 하위 반대 증거를 나눠 직접 비교한다. |
| 지표 계산 | [TA Radar](https://github.com/AntalphaAI/TA-Radar/blob/main/SKILL.md) | 통일된 시세 자료로 계산하고 의미 있는 지표만 설명한다. |
| 관점 변경 | [Al Brooks Price Action](https://github.com/wanghao-SunSky/codex-al-brooks-price-action-skill/blob/main/SKILL.md) | 원래 해석을 거둘 조건을 정하고 이후 세 봉의 종가로 다시 확인한다. |
