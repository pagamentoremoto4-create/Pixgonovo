# ConsultaVIP: cartão inicial do cliente — 10.1.46

- `/start` e `/menu` exibem banner, nome, ID real Telegram, situação da assinatura, nome do plano, vencimento, contador de consultas e situação do vínculo WhatsApp junto aos botões.
- A assinatura vinculada continua sendo lida da fonte WhatsApp existente. A alteração não cria licenças nem transfere saldo.
- Cliente sem assinatura vê “Nenhum plano ativo”, “Assinar” e “Vincular WhatsApp”; vencidos e suspensos não aparecem como ativos.
- A saudação em mensagem separada foi removida. Links `/start planos` e `/start assinar` preservam os botões de compra dentro do próprio cartão com as informações do cliente.
- O cadastro é atualizado ao abrir `/menu`, para mostrar o nome Telegram atual.
- Dados pessoais do perfil são exibidos somente no privado. Em grupo, o cartão orienta a abrir o privado.
- Comandos de entrada são reconhecidos por inteiro, evitando disparar o menu quando `/start` ou `/menu` aparece dentro de um texto de configuração.
- Nomes e mensagem personalizada são limitados para caber na legenda da foto; o banner personalizado e a administração da versão anterior são preservados.

Validação: testes de perfil ativo, sem plano, vencido, suspenso, assinatura compartilhada, isolamento de identidade, privacidade em grupos, tamanho da legenda, comandos e cartão único com botões. Regressão ativa do projeto, excluindo o teste legado `v12-runtime.test.js`, anteriormente obsoleto; inicialização em banco temporário sem credenciais externas. Nenhuma mensagem de teste para clientes, consulta paga ou alteração financeira real foi feita.
