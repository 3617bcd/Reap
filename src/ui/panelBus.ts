/** 패널 바깥(대화상자·동작)에서 패널을 열 때 쓰는 통로. 편집기 셸이 채운다. */
export const panelBus: { open?: (id: string) => void } = {};
