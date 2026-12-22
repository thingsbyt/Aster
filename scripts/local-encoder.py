"""CPU-only, stdin/stdout inference for a locally installed MiniLM-L6-v2.
No downloads, model code, pickle, conversation log or disk index.
"""
import sys, json, base64
from pathlib import Path
import torch
import torch.nn.functional as F
from safetensors.torch import load_file
from tokenizers import Tokenizer

torch.set_num_threads(3)
torch.set_num_interop_threads(1)
folder = Path(sys.argv[1])
config = json.loads((folder/'config.json').read_text(encoding='utf8'))
assert config['model_type'] == 'bert' and config['hidden_size'] == 384
assert config['num_hidden_layers'] == 6 and config['num_attention_heads'] == 12
weights = load_file(str(folder/'model.safetensors'), device='cpu')
tokenizer = Tokenizer.from_file(str(folder/'tokenizer.json'))
tokenizer.enable_truncation(max_length=256)
tokenizer.enable_padding()

def linear(x, key):
    return F.linear(x, weights[key+'.weight'], weights[key+'.bias'])

def norm(x, key):
    return F.layer_norm(x, (384,), weights[key+'.weight'], weights[key+'.bias'], config['layer_norm_eps'])

@torch.inference_mode()
def encode(strings):
    tokens = tokenizer.encode_batch(strings)
    ids = torch.tensor([t.ids for t in tokens])
    mask = torch.tensor([t.attention_mask for t in tokens], dtype=torch.bool)
    batch, n = ids.shape
    x = norm(weights['embeddings.word_embeddings.weight'][ids]
             + weights['embeddings.token_type_embeddings.weight'][0]
             + weights['embeddings.position_embeddings.weight'][:n], 'embeddings.LayerNorm')
    for i in range(6):
        layer = 'encoder.layer.'+str(i)+'.'
        q,k,v = [linear(x, layer+'attention.self.'+key).reshape(batch,n,12,32).transpose(1,2)
                 for key in ('query','key','value')]
        a = F.scaled_dot_product_attention(q,k,v,attn_mask=mask[:,None,None,:])
        y = linear(a.transpose(1,2).reshape(batch,n,384), layer+'attention.output.dense')
        x = norm(x+y, layer+'attention.output.LayerNorm')
        y = linear(F.gelu(linear(x, layer+'intermediate.dense')), layer+'output.dense')
        x = norm(x+y, layer+'output.LayerNorm')
    vectors = F.normalize((x*mask[:,:,None]).sum(dim=1)/mask.sum(1,keepdim=True),dim=1)
    return vectors.contiguous().numpy().astype('<f4',copy=False).tobytes()

if __name__ == '__main__':
    for line in sys.stdin.buffer:
        items = json.loads(line)
        assert isinstance(items,list) and 1 <= len(items) <= 64
        assert all(isinstance(s,str) and len(s)<=2000 for s in items)
        data = b''.join(encode(items[i:i+12]) for i in range(0,len(items),12))
        print(base64.b64encode(data).decode('ascii'),flush=True)
