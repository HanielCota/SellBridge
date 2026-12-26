# 2026-12-23: Etiqueta da venda digitada vai junto com o pedido

**Decisão:** na venda registrada à mão, o revendedor só envia o pedido ao fornecedor com o arquivo da etiqueta. O fornecedor imprime no painel, no link do pedido ou na impressão em lote. O revendedor pode trocar o arquivo até o pacote sair.

**Quem decidiu:** Guilherme, em 23/12/2026, respondendo ao plano: "Pode, obrigatória". Segue a de 19/12: sem etiqueta o fornecedor não consegue enviar.

**Por quê:** nenhuma loja conectada entrega a etiqueta dessa venda. Pedir o arquivo por fora exigia trabalho manual do revendedor e do fornecedor.

**Regras:**

- Pedido com mais de um pacote de fornecedor: um arquivo por pacote, incluído na página do pedido depois do envio. Cada fornecedor vê só o seu.
- Aceita PDF, foto (vira PDF no navegador) e ZPL, com até 5 MB e 4 páginas. O servidor confere o tamanho, o conteúdo (não o nome) e os comandos do ZPL. O navegador confere o número de páginas e recusa PDF com senha: isso só afeta a impressão, não quem abre o arquivo.
- Se uma loja conectada assumir a venda, vale a etiqueta da loja: o arquivo some da tela na hora.
- O arquivo fica criptografado no banco, amarrado ao pacote, sem endereço público e fora dos logs.
- Apagado em até 1 hora depois de entregue, devolvido ou assumido pela loja; 7 dias depois de cancelado; 30 dias depois que o pacote saiu, sem confirmação de entrega (ocorrência ou correção de rastreio não reinicia o prazo); 60 dias depois de recebido, se o pacote nunca sair.

**Descartado:**

- Etiqueta opcional: o fornecedor voltaria a ter de pedir o arquivo.
- Disco do servidor ou armazenamento externo: exigiria volume ou serviço novo, com cópia de segurança e permissões à parte, para arquivos pequenos e de vida curta.
