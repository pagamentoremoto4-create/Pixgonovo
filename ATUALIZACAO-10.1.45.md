# ConsultaVIP: administração Telegram — 10.1.45

## Cliente
- Menu com nome, situação da assinatura, vencimento e consultas realizadas.
- Botões para consultas, histórico, plano, renovação, vínculo, instruções e suporte.
- Banner e boas-vindas exclusivos do ConsultaVIP, configuráveis pelo administrador.
- Suporte abre o contato configurado em um botão.

## Administração no próprio bot
- Botão Administração no menu do administrador e comando `/admin` no privado.
- Somente `ADMIN_TELEGRAM_ID`/`ADMIN_ID` e IDs numéricos da lista opcional `CONSULTAVIP_ADMIN_IDS` podem usar a administração. Nenhum administrador novo é criado automaticamente.
- Cada callback e cada mensagem verifica novamente ID, conversa privada e correspondência do remetente com o chat. Encaminhar uma mensagem ou conhecer o callback não concede acesso.
- Resumo de cadastros, assinaturas, vínculos, consultas pendentes e Pix pendentes.
- Clientes com paginação e busca por nome, número ou ID Telegram.
- Ativação/renovação por plano, acréscimo de dias, suspensão e reativação. Cadastros Telegram vinculados alteram a assinatura WhatsApp original; não criam outra licença nem transferem saldo.
- Planos: criar, alterar nome/preço/duração e ativar/desativar, nas mesmas tabelas do painel.
- Consultas: histórico, situação e recuperação do resultado existente, sem comprar nova consulta. A disponibilidade dos comandos Dhru é compartilhada com WhatsApp.
- Pagamentos: consulta de situação no gateway e acompanhamento pelo mecanismo existente. Não existe botão de aprovação manual de Pix.
- Campanha: cinco artes/textos, destinos já configurados, pausa/reativação, intervalo e antecipação da próxima rodada. Antecipar exige confirmação e usa o worker existente. Pausar preserva o progresso; um envio já em processamento pode concluir.
- Vínculos: conferir e desvincular, preservando assinatura WhatsApp e saldos.
- Aparência: boas-vindas, upload de banner com até 5 MB e contato de suporte. O banner é validado e otimizado, sem alterar os demais bots.
- Configurações sensíveis e credenciais continuam no painel protegido; nenhum token é mostrado no Telegram.
- Ações de alteração usam confirmação pessoal de uso único, com validade de cinco minutos. Administração registra ações em `consultavip45_admin_audit`.

## Verificação
- Testes de autorização, grupo/encaminhamento, confirmação expirada/repetida, operação concorrente de dias, vínculo modificado, licença compartilhada, Pix, campanha, planos, resultados e upload de imagem.
- Regressão ativa do projeto, excluindo o teste legado `v12-runtime.test.js`, já obsoleto anteriormente.
- Inicialização e páginas autenticadas verificadas com banco temporário e sem credenciais externas.
- Nenhuma consulta paga, alteração de assinatura real, aprovação de pagamento ou disparo de anúncio de teste foi feita na validação.

## Como abrir
No Telegram ConsultaVIP, envie `/menu` e toque em **Administração**. Também é possível usar `/admin` no privado do bot. O comando administrativo só aparece nos comandos dos chats autorizados.
