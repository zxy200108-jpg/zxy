# 豆剧工作台 iOS — 明天早上测试步骤

## 现状
- SwiftUI 源码已写完（本文件夹），无任何真实 API Key。
- 这台机器是 Linux、无 Xcode，Mac mini 今晚也连不上，所以 IPA 还没产出。
- 已备好 GitHub Actions 云编译（和你之前 douju-ios-cloud 一条路）：推上去自动出未签名 IPA。

## 出 IPA（约 5 分钟）
1. 在 GitHub 新建一个私有仓库（比如 douju-ios），把本文件夹全部内容推上去
   （含隐藏文件夹 `.github`，别漏；或直接上传 `douju-ios-source.zip` 解压后的内容）。
2. 仓库页面 → Actions → 「Build unsigned IPA」→ Run workflow（push 到 main 也会自动跑）。
3. 跑完在该次运行页面底部下载 artifact `DouJu-unsigned-ipa`，里面就是 `DouJu-unsigned.ipa`。
4. 用你自己的签名工具签名安装到 iPhone（Bundle ID 是 com.douju.workbench，签名工具里可改）。

## 装好后测试顺序
1. 打开 App，底部 7 个页：项目 / 剧本 / 审核官 / 分镜 / 生成 / 成片 / 设置。
2. 设置页：填 BYY Key 和 token01 Key → 保存 → 点「测试 BYY 连接」，应显示连接正常。
   Key 只存手机钥匙串。
3. 剧本页：粘贴一段剧本（不会自动审核）。
4. 审核官页：点「审核」→ 出驳回问题单；点「代改」是另一个按键，代改稿不会自动覆盖原稿，确认后手动替换。
5. 分镜页：+ 加镜头，填画面提示词和台词，选时长。
6. 生成页：选镜头和模型 → 提交生成（花 BYY 额度）→ 自动轮询 → 出片后去成片页播放。

## 已知未完成
- 首版骨架：没有资产库（角色参考图/音色绑定）、没有关键帧预演、没有 ffmpeg 合成多镜头、没有模板库。
- 生成只带文字提示词（台词拼进提示词），参考图/参考音色上传还没接。
- 文本模型默认 deepseek-v4-flash（token01），设置页可改。
- 代码未经真机编译验证（无 Xcode 环境）；若 Actions 编译报错，把日志发回来修。
