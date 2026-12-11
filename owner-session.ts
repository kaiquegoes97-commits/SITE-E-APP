// O PIN do dono desbloqueado fica só na memória desta sessão (nunca em
// localStorage): os formulários da área do dono o enviam nas ações que o
// servidor protege. Bloquear a área ou fechar o app apaga o PIN daqui.
let ownerPin: string | null = null;

export function setOwnerPin(pin: string | null): void {
  ownerPin = pin;
}

export function getOwnerPin(): string {
  return ownerPin ?? "";
}
