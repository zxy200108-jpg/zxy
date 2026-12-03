export function giftNameKey(value){return String(value||'').normalize('NFKC').replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g,'').replace(/\s+/g,'').trim();}
export function giftMatches(binding,event){const value=String(binding||'');return value.startsWith('id:')?value.slice(3)===String(event.giftId||''):giftBindingKey(value)===giftBindingKey(event.giftName);}

const platformAliases=Object.freeze({'你最好看':'真好看','大啤酒':'啤酒'});
function giftBindingKey(value){const key=giftNameKey(value);return platformAliases[key]||key;}
