// ATLAS 0.7.0 — projeto Supabase exclusivo do ATLAS (plano Free).
// url: "Project URL"; key: chave PÚBLICA (anon / publishable). NUNCA colocar aqui a service_role/secret.
// Ao preencher a url, incluir a mesma origem em connect-src do index.html (o teste SY14 confere).
// url vazia = sincronização indisponível (o app funciona como na 0.6.0).
export const SYNC_CONFIG = {
  url: 'https://cawqxwlhxadvdazdmrft.supabase.co',
  key: 'sb_publishable_GWk3jvf37DY1K2cQ7ioL3A_lsQqdKkU',
  allowSignUp: false, // cadastro público desativado no projeto: contas criadas pelo responsável
};
