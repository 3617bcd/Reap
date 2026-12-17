/** 단축키가 소스 모니터 동작을 부르는 통로. 소스 모니터가 떠 있을 때만 채워진다. */
export const sourceBus: Partial<Record<'playPause' | 'markIn' | 'markOut' | 'addMarker' | 'stepBack' | 'stepFwd', () => void>> = {};

/** A10 검색 결과를 누르면 그 자산을 소스 모니터에 열고 이 프레임으로 간다(모니터가 열릴 때 한 번 쓴다) */
export const sourceSeek: { assetId?: string; frame?: number } = {};
