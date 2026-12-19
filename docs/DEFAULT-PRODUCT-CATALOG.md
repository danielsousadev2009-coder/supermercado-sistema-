# Catálogo inicial de produtos

A migration `202612180009_default_product_catalog.sql` adiciona dez produtos de referência para cada loja já cadastrada e para cada loja criada depois da migration. Os cadastros são independentes por loja; não compartilham estoque nem preço.

Os produtos começam inativos, com preço e estoque zerados e sem classificação fiscal. Antes de ativar um item, a loja deve conferir se marca, embalagem e código de barras correspondem ao produto físico e preencher seus próprios preços, estoque e dados fiscais. Os códigos EAN/GTIN identificam uma apresentação específica; produtos parecidos ou embalagens diferentes podem ter códigos diferentes.

Os nomes, códigos e miniaturas do catálogo inicial foram consultados na base colaborativa [Open Food Facts](https://world.openfoodfacts.org/) em 18/12/2026. As miniaturas são carregadas do CDN do Open Food Facts e precisam de conexão à internet; se uma imagem não carregar, o app mostra um ícone padrão. A base é mantida por colaboradores e pode conter erros ou dados desatualizados; a loja deve validar cada item na embalagem. A base de dados é disponibilizada sob a licença [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/1-0/) e as imagens sob a licença [Creative Commons Attribution-ShareAlike 3.0](https://creativecommons.org/licenses/by-sa/3.0/), conforme os [termos do Open Food Facts](https://world.openfoodfacts.org/terms-of-use).

Para disponibilizar o catálogo no Supabase, aplique a migration no banco do projeto. A migration não altera produtos já cadastrados; se uma loja já tiver um dos códigos, esse item é mantido sem duplicação.
