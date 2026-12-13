# ConsultaVIP Tech — 10.1.44

## Atendimento
- Menu do bot ConsultaVIP com banner Neon Tech e botões: aparelhos, consultas gerais, histórico, plano, vincular WhatsApp, renovar, como usar e suporte.
- As consultas de aparelhos vêm dos comandos Dhru ativos já vinculados no painel. Não expõe todo o catálogo de vendas nem habilita serviços desativados.
- Dados solicitados campo a campo; campos opcionais têm botão Pular. Cancelar antes do envio não cria consulta.
- Execuções Telegram possuem referência `cvprivate-ID`, destino persistido e resultado privado. Callback e consulta de status usam a mesma referência; pedidos sem confirmação ficam para conferência, sem nova compra automática.
- Histórico verifica a identidade antes de recuperar resultados. Consultas Yan novas com retorno em texto são guardadas para recuperação; links usam a proteção temporária existente. Resultados antigos não armazenados continuam nas mensagens originais.

## Assinatura compartilhada
- Telegram gera código de uso único válido por cinco minutos. O assinante envia o código no próprio WhatsApp privado para comprovar a posse da assinatura ativa.
- Vínculo consulta a assinatura original, com a mesma validade, suspensão e contador. Não transfere saldo, clientes ou pedidos das lojas.
- Renovação pelo Telegram vinculado estende a assinatura WhatsApp original. Licenças independentes continuam disponíveis para clientes não vinculados.
- Administração pode conferir e desfazer vínculos em `/admin/consultavip/tech`.

## Pix
- ConsultaVIP no WhatsApp tenta o botão Copiar Pix e preserva código em texto quando incompatível.
- Monitoramento do Pix da assinatura passa a iniciar mesmo se houver erro ao apresentar a mensagem.
- Hero SMS Telegram passa a incluir Copiar Pix no QR Code, preservando o código em texto.
- Uma migração ativa o Pix com botão para todos os telefones, sem ativar o menu visual. O administrador pode alterar essa preferência depois.

## Divulgação
- Cinco artes JPEG otimizadas, cerca de 547 KB juntas; cinco textos alternados por rodada.
- Campanha própria na Central de anúncios, com os destinos de anúncios já configurados e os grupos/status das campanhas ativas. Não ativa divulgação privada para clientes nem destinos de vendas.
- Primeira rodada em 24 horas; intervalo de 24 horas após concluir a rodada, com cinco minutos entre grupos. Pausar, editar e enviar agora permanecem na Central de anúncios.
- Não foram feitos disparos de teste para clientes nem consultas pagas durante a validação.

## Validação
- Testes automatizados de vínculo, validade, privacidade, execução, duplicação de callbacks, entrega incerta, cancelamento, campos opcionais, rotação de campanha e compactação das artes.
- Testes de regressão ativos do projeto e inicialização em banco temporário sem credenciais externas; painel e imagens exigem autenticação.
- O teste legado `v12-runtime.test.js` continua excluído por depender de funções antigas já removidas antes desta alteração.
- A confirmação visual no aplicativo e uma consulta real pelo proprietário dependem do teste no bot após a publicação.
