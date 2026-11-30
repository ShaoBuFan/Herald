import os
import requests
import json

# 注意：deepseek-flash 当前会把内部通道文本拼进 content，见
# docs/research/deepseek-flash-content-corruption.md
# 密钥不入库：优先环境变量，其次同目录 .env（已被根 .gitignore 忽略）
def load_api_key():
    key = os.environ.get("DEEPSEEK_API_KEY")
    if key:
        return key
    env_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
    if os.path.exists(env_path):
        with open(env_path, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line.startswith("DEEPSEEK_API_KEY="):
                    return line.split("=", 1)[1].strip()
    raise RuntimeError("找不到 DEEPSEEK_API_KEY：设置环境变量或在本目录 .env 里填写")


api_key = load_api_key()

url = "https://api.deepseek.com/chat/completions"
headers = {
    "Authorization": f"Bearer {api_key}",
    "Content-Type": "application/json",
}

payload = {
    "model": "deepseek-flash",
    "messages": [
        {"role": "system", "content": "You are a helpful assistant"},
        {"role": "user", "content": "Hello"},
    ],
    "stream": False,
    "reasoning_effort": "high",
    "thinking": {"type": "enabled"},
}

resp = requests.post(url, headers=headers, data=json.dumps(payload))
resp.raise_for_status()
print(resp.json())