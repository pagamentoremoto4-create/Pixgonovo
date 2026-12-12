# Correção de DDD em anotações estreitas — 10.1.41

O leitor podia rejeitar números altos/estreitos e marcá-los como aleatórios. A falha foi reproduzida em exemplos locais de 51 azul, nos quais a leitura anterior confundia o formato do 1 ou não alcançava a confiança mínima.

Agora o trecho da anotação também passa por corte das margens e normalização da largura. As leituras continuam sem substituição de caracteres ou redução do limite de confiança: dois modos precisam concordar, somente DDD brasileiro válido é aceito e resultados conflitantes permanecem aleatórios para conferência.

O QR Code original não é alterado. A correção vale para a leitura de novas inclusões; não reclassifica automaticamente estoque já confirmado. O cadastro individual manual, a conferência do lote e a configuração dos avisos de reposição permanecem disponíveis.

Testes locais com anotações representativas: 51 azul e 11 verde em formato condensado e JPEG com compressão, anotação regular, ausência de anotação, texto de pacote de internet e DDD inexistente. Não houve envio real de avisos nem uso de dados de ativação reais nos testes.

Diagnóstico: uma linha ESIM_DDD_RESULT por imagem indica recognized, low_confidence, conflicting_readings, no_annotation_region, blank_annotation, qr_not_found, timeout, reader_unavailable ou reader_error. Não registra imagem, caminho, texto bruto reconhecido ou dados LPA.
