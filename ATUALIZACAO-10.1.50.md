# ConsultaVIP 10.1.50

O PDF do Telegram passa a mostrar uma orientação explícita para tocar no arquivo e baixar/abrir. Sua prévia é limitada às primeiras cinco linhas não vazias, respeitando também o limite de caracteres da legenda. O texto completo permanece salvo integralmente.

O botão do PDF agora se chama “📄 Baixar em texto”. Ao clicar, entrega um único arquivo consulta-ID.txt em UTF-8 com o resultado completo, sem dividir em caixinhas ou fazer nova consulta. O callback anterior continua aceito para PDFs já entregues, com as mesmas verificações de propriedade e intervalo entre cliques.

Preservados a cópia direta das consultas curtas da Dhru, o PDF original, Refazer consulta, Menu e o fluxo WhatsApp. Nenhuma nova página ou link externo foi criado.

Validação: 20 testes focados passaram; inicialização e páginas protegidas verificadas com banco temporário, sem consultas pagas ou mensagens reais. Sintaxe e diff verificados.
