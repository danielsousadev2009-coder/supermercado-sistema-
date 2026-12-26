import test from 'node:test'; import assert from 'node:assert/strict'; import {readFileSync} from 'node:fs';
const css=readFileSync(new URL('../src/App.css',import.meta.url),'utf8');
test('PDV cards nao sobrepoem com muitos produtos',()=>{
 assert.match(css,/\.pdv-product-list\{[^}]*grid-auto-rows:max-content/);
 assert.match(css,/\.pdv-product-list>button\{min-height:196px;height:100%;overflow:hidden/);
 assert.match(css,/-webkit-line-clamp:2/);
 assert.match(css,/@media \(max-width:1100px\)\{\.pdv-product-list/);
});
test('categorias enxutas e voucher',()=>{
 const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
 assert.match(app,/\['Bebidas','Alimentos','Limpeza','Higiene','Escolar','Outros'/);
 assert.match(app,/voucher_food:'Vale Alimentação'/); assert.match(app,/voucher_meal:'Vale Refeição'/);
 const fiscal=readFileSync(new URL('../../desktop/src/fiscal.cjs',import.meta.url),'utf8');
 assert.match(fiscal,/voucher_food: \{ formaPagamento: '10'/); assert.match(fiscal,/voucher_meal: \{ formaPagamento: '11'/);
});
test('Alt+Tab nao recarrega nem cai na implantacao',()=>{
 const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
 assert.match(app,/sessionUserIdRef\.current === nextSession\.user\.id\) return/);
 assert.match(app,/saved !== 'Implantação' \? saved : 'Vendas'/);
 assert.match(app,/zenira-pdv-cart/);
});
