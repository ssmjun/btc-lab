# BTC 전략 판단과 검증

**롱·숏·관망 중 한 관점**을 고르고, 근거와 반대 증거를 하나씩 제시한다. 거래소·계약·시간봉·마감 시각을 적고 어떤 가격에서 판단을 바꿀지 밝힌다. 관망이면 롱과 숏을 각각 다시 검토할 조건을 적는다. 현물에서 숏은 하락 시나리오를 뜻한다.

과거에 비슷한 움직임이 나타난 뒤 **세 봉 동안의 결과**를 비교할 때는 당시까지 확인할 수 있었던 자료만 쓴다. 유사 사례 수와 결과의 분산을 살피고, 관찰 구간이 겹치는 사례를 독립적인 표본으로 세지 않는다. 사례별 상승 비중을 매매 승률로 해석하지 않는다.

아래는 설계에 참고한 공개 스킬 14개와 BTC Note에서 확인할 사항이다. 출처 이름은 참고한 방법을 가리킨다. 실제 데이터 제공자와 계산 항목은 해당 분석 결과에서 확인한다.

## 시장 국면과 시나리오

| 참고 자료 | 적용할 판단 | 주의점 |
| --- | --- | --- |
| [Regime Detection for Strategy Switching](https://github.com/min9lin9/algo-trading-skills/blob/main/skills/regime-detection-for-strategy-switching/SKILL.md) | 추세·횡보·변동성 급등을 먼저 구분한다. 고저점 구조와 EMA 기울기로 추세를, ATR로 변동폭을 확인한다. | ATR 급등만으로 방향을 정하지 않는다. |
| [Binance Signal Engine](https://github.com/eplt/binance-signal-engine/blob/main/SKILL.md) | 큰 봉의 흐름과 작은 봉의 진입 조건을 나눈다. EMA와 RSI가 충돌하면 그 이유를 적는다. | 같은 종가에서 파생된 지표를 독립 투표로 합산하지 않는다. |
| [Al Brooks Price Action](https://github.com/ovels/al-brooks-price-action/blob/main/skills/al-brooks-price-action/SKILL.md) | 종가 돌파, 경계 재시험, 추세 중 눌림을 구분한다. 롱은 지지 회복, 숏은 저항 아래 재하락을 확인한다. | 진행 봉의 꼬리만으로 돌파를 확정하지 않는다. |
| [Mean Reversion Engineer](https://github.com/DaviddTech/ai-trading-agent/blob/main/skills/mean-reversion-engineer/SKILL.md) | 횡보장에서는 하단 이탈 후 복귀와 상단 돌파 실패를 각각 반등·하락 가설로 검토한다. | 추세가 강하면 RSI 극단값만으로 역방향을 택하지 않는다. |
| [Trading Plan Generator](https://github.com/jamesrochabrun/skills/blob/main/skills/trading-plan-generator/SKILL.md) | 확인 가격에서 무효화 가격까지의 거리와 다음 지지·저항까지의 여지를 같은 단위로 비교한다. | 비용과 예상 체결가를 반영하고 근거 없는 목표가를 만들지 않는다. |
| [Stop Loss Strategies](https://github.com/SKE-Labs/agent-trading-skills/blob/main/skills/risk-management/stop-loss-strategies/SKILL.md) | 구조가 깨지는 가격과 평소 변동폭을 비교한다. 관점을 거둘 마감 조건과 모의 손절 조건을 따로 적는다. | 가격 급변 시 실제 체결가는 다를 수 있다. |

## 수급과 반대 증거

| 참고 자료 | 적용할 판단 | 주의점 |
| --- | --- | --- |
| [BytNode Market Analysis](https://github.com/bytnode/bytnode-skills/blob/main/skills/bytnode-market-analysis/SKILL.md) | 같은 시간의 가격·미결제약정 변화를 맞추고, 매수·매도 주도 체결량의 누적 차이(CVD)로 돌파가 뒷받침되는지 본다. | 한 거래소의 체결량 차이는 시장 전체의 자금 유입액과 다르다. |
| [OKX CEX Market](https://github.com/okx/agent-skills/blob/github-main/skills/okx-cex-market/SKILL.md) | 현물·무기한, 체결가·표시가·지수가 무엇인지 구분한다. 펀딩비 표시율과 실제 정산율의 시각을 확인한다. | 미결제약정은 BTC 수량, 계약 수, 달러 가치 중 어느 단위인지 명시한다. |
| [CoinGlass API Skills](https://github.com/coinglass-official/coinglass-api-skills/blob/main/SKILL.md) | 미결제약정·펀딩·청산을 따로 확인한다. 가정한 청산 구간과 수신된 강제청산 체결을 구분한다. | 추정 청산가가 실제 포지션 집중을 입증하지는 않는다. |
| [On-Chain Analysis](https://github.com/SKE-Labs/agent-trading-skills/blob/main/skills/crypto-trading/on-chain-analysis/SKILL.md) | 확정 거래 수와 미확정 대기량으로 네트워크 상황을 설명한다. 관측 시점과 최신성을 표시한다. | 네트워크 혼잡도를 거래소 순유입이나 매수·매도 신호로 바꾸지 않는다. |

## 전략 검증

| 참고 자료 | 적용할 판단 | 주의점 |
| --- | --- | --- |
| [Walk-Forward CV](https://github.com/ml4t/skills/blob/main/validation/walk-forward-cv/SKILL.md) | 각 평가 시점보다 앞선 자료로만 학습하고 다음 구간을 평가한다. 구간별 롱·숏 거래 수와 비용 차감 결과를 분리한다. | 거래가 드문 쪽은 표본 부족을 밝힌다. |
| [Purging and Embargo](https://github.com/ml4t/skills/blob/main/validation/purging-embargo/SKILL.md) | 세 봉 뒤 결과를 학습하려면 그 세 봉이 모두 끝난 사례만 허용한다. 학습 결과 구간이 평가 기간을 침범하면 제외한다. | 단순 시간순 정렬만으로 미래 정보 유입이 사라지지 않는다. |
| [Backtesting Bias Avoidance](https://github.com/quantskills/skill-backtesting-bias-avoidance/blob/main/SKILL.md) | 마감 신호를 다음 봉 시가에 체결한 것으로 가정하고 진입과 종료 양쪽의 수수료와 슬리피지를 뺀다. | 세금 등 실제로 반영하지 않은 비용과 강제 정산 여부를 밝힌다. |
| [Backtest Expert](https://github.com/tradermonty/claude-trading-skills/blob/main/skills/backtest-expert/SKILL.md) | 같은 평가 기간에 비용을 높인 결과와 기본 가정의 결과를 비교한다. 단순 보유 대비 성과와 최대 낙폭도 확인한다. | 검증 결과를 본 뒤 고른 조건은 새 표본에서 다시 평가한다. |

## 4시간 돌파 시그널

바이낸스 BTCUSDT 무기한에서 60봉 고가를 넘는 마감, 240봉 단순평균 상회 및 6봉 전 대비 평균선 상승, 최근 3봉 매수 주도 체결 우위를 모두 요구한다. 반대 방향인 숏은 개발 및 선별에서 손실이어서 보류한다. 다음 시가에 모의 진입해 20봉 진폭 평균의 3배로 초기 손절 폭을 정한다. 위험 예산 1%와 최대 1배는 실험 가정이다. 스톱은 30봉 저점에 맞춰 올리고 UTC 분기 말에는 포지션을 닫는다. 종가 신호와 현재 보유 상태를 구분한다.

이후 검증에서 22건 +1.11%, 비용 2배 −0.02%, 최대 이익 거래 제외 −2.56%였다. 실전 우위는 약하다. 기존 AI가 롱 또는 숏이어도 돌파 전략의 신호로 해석하지 않는다. ML 모형의 funding은 유사 사례의 정산 자료 누락을 뜻하며 이때는 관망한다. 펀딩 정산액은 부호를 보존하여 매매 손익에 합산하고 비용 2배에서는 수수료와 슬리피지만 올린다.

## 비교용 AI 모델의 기본 가정

- 가격과 변동성 관련 14개 입력에 가능한 경우 체결·미결제약정·펀딩비·온체인 정보를 더한다. EMA 20·50, 최근 3·12·48봉 가격 변화, Wilder 방식의 ATR·RSI·ADX, 직전 20봉 범위와 상대 거래량, 몸통·꼬리를 사용한다. 매수 주도량은 바이낸스 캔들의 기초자산 수량이다. 업비트에서 이 값은 비워 둔다.
- [거리 가중 최근접 이웃](https://scikit-learn.org/stable/modules/neighbors.html)으로 관측 시점보다 앞서 결과가 확인된 3봉 구간 중 서로 겹치지 않는 최대 24개를 고른다. 거래별 비용 후 손익을 거리 가중 평균한다. 부족한 보조 지표 수치는 현재 값으로 채우지 않는다. 온체인 수치는 [Coin Metrics](https://community.coinmetrics.io/)의 BTC 일별 거래 수에 48시간을 더한 뒤 전주 대비로 비교한다. 공개 데이터 수정 이력까지 복원하는 시점별 원장 자료는 아니다.
- `rejects`에서 stale은 자료 지연, sample은 16개 미만, shock은 변동폭 급등 또는 양방향 경계 침범, edge는 순손익 또는 위험 대비 우위 부족, cost는 두 배 비용에서 우위 소멸이다. trend는 역추세, flow는 3봉 체결 불균형 반대, crowd는 약정 증가와 같은 방향 펀딩 부담, reversal은 반대 방향의 범위 복귀다. 임계값은 실험용 기본 가정이다.
- 마감 다음 시가에 1배로 진입하고 최근 3봉의 반대편 극값까지 거리에 0.15 ATR을 더한 뒤 1.1~1.8 ATR 범위로 제한해 손절 거리를 잡는다. 목표 폭은 그 1.65배다. 손절과 목표가가 한 봉에 모두 걸리면 손절 우선이며 불리한 갭은 시가에 반영한다. 최대 3봉까지 보유한다. 비용은 진입·종료 각각 수수료 5bp와 슬리피지 2bp를 거래대금에서 뺀다. 무기한에서는 실제 정산 펀딩률과 표시가격으로 지급·수취액을 반영한다. 자료가 누락되면 fundingMissing을 표시하고 비교에서 제외한다. 세금·강제청산·레버리지는 손익 계산에서 제외한다.
- 최근 30% 구간의 각 판단 시점에서 과거 자료로만 다시 비교한다. 동일 전략 안에서는 포지션을 중복 보유하지 않는다. 방향별 누적 수익률은 전체 거래에서 그 방향만 추려 별도로 복리 계산한다. drawdown은 종료 거래 기준이며 장중 위험을 과소평가할 수 있다. stressed는 신호는 그대로 두고 비용만 2배로 계산한 값이다.
