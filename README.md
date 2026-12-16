# 羽剑 · Local demo · 本地演示

A demo of a sports booking and club management product. It runs entirely on your computer with sample data and simulated payments. Nothing real is charged or sent.

这是一个运动订场和俱乐部管理产品的演示，完全在你自己的电脑上运行，使用示例数据和模拟支付，不会产生真实扣款或短信。

## Run it · 运行

You need Docker Desktop (open), Node 22 or newer, and git. 需要 Docker Desktop（保持打开）、Node 22 以上和 git。

Paste this to your AI coding assistant (Claude Code, Codex, Cursor or similar) · 把下面这段发给你的 AI 助手：

```text
Please run this demo on my computer: https://github.com/swang577/yujian-demo
Clone it if it is not here yet, then run ./infra/demo/demo.sh setup inside it and wait for it to finish (the first run can take 10 to 15 minutes). If something is missing, help me install it and run it again. When it is done, give me the three website addresses. Do not delete any data or Docker volumes.
```

Or run it yourself · 或者自己运行：

```bash
git clone https://github.com/swang577/yujian-demo.git
cd yujian-demo
./infra/demo/demo.sh setup
```

Then open any of the three and tap a 演示登录 button:

- http://localhost:3200/login · players 用户端
- http://localhost:3100/login · venues and coaches 场馆与教练端
- http://localhost:3101/login · platform admin 平台后台

 No text message needed. 点“演示登录”按钮即可，不需要验证码。

Stop it with `./infra/demo/demo.sh down` (data is kept), start it again with `./infra/demo/demo.sh up`.

## Good to know · 说明

- Payments open a mock payment page. Press Pay. 支付页是模拟的，点支付即可。
- Photo uploads don't work in the local demo. 本地演示暂不支持上传图片。
- Tested on macOS. 目前只在 macOS 上测试过。
