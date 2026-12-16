# 时尚图像服装检测与解析演示系统

输入穿搭照片，输出目标框、穿着者轮廓和逐像素服饰类别。Faster R-CNN 与 DeepLabV3 复现课程第 3 章的检测和分割示例。SegFormer 补充上衣、裤装、连衣裙、帽子等细类。三条分支各自读取同一张图，框与掩码之间没有实例归属关系。


## 课程实验：采集、清洗、训练与测试

从 [CCP 作者公开仓库](https://github.com/bearpaw/clothing-co-parsing/tree/fe34fb77721a9973fbae92c05f7f12b664d10110) 爬取固定版本的文件索引，按路径收集已有照片和人工标注。照片最初来自 Lookbook。本实验通过索引与批量压缩包采集，每个文件核对 Git blob SHA。来源论文为 Yang、Luo、Lin 的 *Clothing Co-Parsing by Joint Image Segmentation and Labeling*（CVPR 2014）。

| 数据阶段 | 张数 | 用途 |
|---|---:|---|
| 实际取得 | 2,098 | 1,004 张带像素标签，1,094 张只有图级标签 |
| 清洗保留 | 2,094 | 去重 2 张，另有 2 张映射后无有效服饰像素 |
| 保留像素标注 | 1,001 | 随机种子 20261216，训练 800、验证 100、测试 101 |
| 保留图级标注 | 1,093 | 单独存放，未参与像素训练或评估 |

清洗检查解码、尺寸、标注范围、图像与掩码对齐；按 RGB 哈希及感知哈希结合缩略图色差去重，优先保留像素标注。逐图审核见 [manifest.jsonl](training/manifest.jsonl)，统计见 [cleaning.json](training/cleaning.json)。原图、人工掩码与中间缓存保存在本机。

冻结预训练 SegFormer，将 18 类输出映射到 10 种服饰和背景/身体共 11 组，在分割分数上训练 209 个参数的残差分类层。忽略无法对齐的标签。256 × 256 输入，AdamW，学习率 0.002，批量 16，加权交叉熵，8 轮。第 6 轮验证集平均 IoU 最高（55.84%）。检测和人物轮廓仍使用原预训练模型。

| 同一批 101 张测试图 | 等分辨率预训练基线 | 课程训练后 |
|---|---:|---:|
| 11 组平均 IoU | 51.31% | 57.32% |
| 10 类服饰平均 IoU | 46.66% | 53.27% |
| 有效像素准确率 | 94.98% | 95.36% |

连衣裙 IoU 从 31.43% 升到 52.20%，上衣从 74.32% 降到 73.11%，包从 54.95% 降到 52.53%。这些数值评价本次 CCP 留出集。完整逐类 IoU、混淆矩阵与训练历史见 [metrics.json](training/metrics.json)。

安装依赖后，在项目目录依次运行：

```powershell
python collect_ccp.py
python clean_ccp.py
python train_ccp.py
python preview_ccp.py
python gui.py --port 8651 --course-head training/course_head.pt --open
```

网页点 **训练实验** 查看人工标注与训练前后结果。三张对照图取测试集编号最小的三张（0018、0034、0043），下载数据并运行预览脚本后生成。下载本仓库即可查看训练指标和使用附带的课程分类层。点 **上传图片** 可运行该权重，内置的四张历史样图用于复现原预训练模型的表现。命令行处理新图可执行 `python demo.py examples/uniform.jpg --course-head training/course_head.pt --out course_results`。运行 `python gui.py --port 8650` 可使用原预训练模型上传推理。

## 文献思路与改进实验

Zhao 等人在 [Pyramid Scene Parsing Network（CVPR 2017）](https://openaccess.thecvf.com/content_cvpr_2017/html/Zhao_Pyramid_Scene_Parsing_CVPR_2017_paper.html) 中用分区池化汇总上下文。本项目借用这个思想，在冻结的 SegFormer 输出分数上计算 1×1、4×4 和 8×8 网格的区域平均分，插值回原大小后与逐点分数拼接，训练轻量残差层。原有 SegFormer 已包含上下文，本实验检验在输出端再汇总一次是否有帮助。

逐点非线性对照采用相同融合层，并将当前位置的分数复制到各输入分支。这样两组的参数数量、初始化、训练设置均一致，可观察引入邻域信息带来的变化。另一组把输入从 256×256 提高至 512×512，沿用原有 209 参数分类层，分数图从 64×64 变为 128×128。两种分辨率都按同样的 256×256 真值掩码评分。所有实验沿用原来的 800/100/101 划分和验证集选轮规则。这批测试图已用于早期演示，属于同一留出集上的后续比较。

| 模型 | 输入 | 可训练参数 | 验证最高 mIoU | 测试 mIoU（11 组） | 测试服饰 mIoU（10 类） |
|---|---:|---:|---:|---:|---:|
| 预训练 | 256 | 0 | — | 51.31% | 46.66% |
| 原课程逐点 | 256 | 209 | 55.84% | 57.32% | 53.27% |
| 逐点非线性 | 256 | 2908 | 56.22% | 55.68% | 51.47% |
| 多尺度上下文 | 256 | 2908 | 56.29% | 56.72% | 52.60% |
| 预训练 | 512 | 0 | — | 66.89% | 63.72% |
| 高分辨率逐点 | 512 | 209 | 66.47% | 67.72% | 64.64% |

512 输入方案在验证集上表现最好，作为新版网页上传时的默认模型。它的测试 mIoU 为 67.72%，原课程模型为 57.32%。同为 512 输入时，直接使用预训练权重为 66.89%，额外训练分类层增加约 0.83 个百分点。多尺度模块的 56.72% 优于等参数逐点对照（55.68%），低于原课程模型。范围限于本次 CCP 划分。

实验记录：[多尺度](training/context/metrics.json)、[逐点对照](training/point_mlp/metrics.json)、[512 输入](training/linear_512/metrics.json)。新版网页的「训练实验」可切换三张相同测试照片，查看各方案在哪些位置把预测改对或改错。

复现实验与网页测试图片：

```powershell
python train_ccp.py --head point_mlp
python train_ccp.py --head context
python train_ccp.py --size 512
python preview_ccp.py --out training/context --compare training
python preview_ccp.py --out training/linear_512 --compare training
```

## 水平翻转对照实验

保持训练完成的 512 权重不变，把服饰分支的输入水平翻转，再将预测翻回原坐标，交换左右鞋、左右臂和左右腿的分数，最后平均两组类别分数。同一份权重、同一批照片、同一评估网格重新跑两种推理，使用完整精度模型输出。已有训练报告用半精度缓存，个别末位略有差异。

| 同一批 101 张测试图 | 512 单次推理 | 512 镜像融合 |
|---|---:|---:|
| 11 组平均 IoU | 67.72% | 68.01% |
| 10 类服饰平均 IoU | 64.64% | 64.95% |
| 像素准确率 | 96.56% | 96.59% |
| 围巾 IoU | 54.54% | 57.42% |
| 半身裙 IoU | 40.62% | 39.75% |

100 张验证图的平均 IoU 从 66.47% 到 67.01%。101 张测试图上增幅为 0.29 个百分点，按照片配对重采样 2,000 次得到的 95% 区间为 −0.70 至 +1.26 个百分点。当前数据不足以断言总体提升稳定。镜像模式只让服饰模型多运行一次。默认网页继续使用单次推理，可运行 `启动网页.cmd --flip` 打开可选镜像模式，在「训练实验」切换测试照片并查看逐类成绩。[完整结果](training/flip_512.json)

```powershell
python evaluate_flip.py
python gui.py --port 8653 --course-head training/linear_512/course_head.pt --flip --open
```

## 网页演示

Windows 双击 **启动网页.cmd**，或在本目录运行 `python gui.py --port 8652 --course-head training/linear_512/course_head.pt --open`。新版地址为 **http://127.0.0.1:8652**，上传图片时使用 512 输入方案。四张样图使用仓库内的实测结果，打开即可浏览。拖动图上分界线比较原图与服饰解析，也可切换人物轮廓或三图对照，下载当前结果图。

点击 **上传图片** 可运行三个模型分析自己的照片。首次推理需要安装下方依赖并准备权重，支持 16 MB、3200 万像素以内的 JPEG、PNG、WebP。上传图片及其结果保存在本机服务的临时目录，正常退出服务时清理。命令行可加 `--clothes-model 路径` 指定服饰模型目录，或加 `--port 端口` 更改监听端口。按 Ctrl+C 退出。网页入口是 [gui.py](gui.py)，模型推理是 [demo.py](demo.py)，界面文件位于 [web](web/)。

## 逐项核对预测

进入「识别结果」中的「局部核对」，从菜单选择一个服饰分割类别或一个检测框。左右两幅图取自同一位置，右图只突出当前对象。可用飞行服的围巾预测演示误判，再切换蓝色围巾图片核对同一类别。新上传的照片也会按其实际预测生成核对对象。

对每项点「正确」「误判」或「看不清」，菜单会显示你的判断，再点一次可撤销。示例的判断保存在当前浏览器标签页的会话中。计数表示已人工查看的项目数。

## 用判断修正当前图片

飞行服样图的输入和分割图均为 512 × 512，右下角的头盔延伸到照片边缘。黄色人物框只表示检测到的人物范围。点「看完整结果」可显示整张叠图。原模型的服饰类别没有头盔，编辑器补充了「头盔 · 人工标注」。在飞行服样图上点「补标头盔（示例人工轮廓）」可将可见的头盔区域加入当前结果。在其他图片上可以使用画笔标注自己的头盔区域。

在「局部核对」点「误判 → 去修正这项」，或直接打开「人工修正」。绿色画笔补入所选类别，红色画笔擦除。点「按笔迹重新分割」后，程序从笔迹出发，按原图颜色、相邻像素的颜色差和距离扩展，更新这一张图的分割边界。「仅应用手涂」精确修改笔迹覆盖的像素。类别菜单也能选择原先漏检的服饰。整张图的某类都判错时可整类改名或移除。检测框可按编号单独移除。

每次应用修改后，这张图的识别叠图、局部核对、右栏统计、围巾复核页面、三图对照、抠图与下载共用保存在本机浏览器的修正结果。局部核对按修正后的类别和检测框重新列出对象。人物轮廓来自独立的人物分割模型。撤销或恢复模型预测会同步更新这些视图。同一份上传文件再次分析也能读回修正。人工修正保存在当前浏览器中。新上传图片使用启动时选择的服饰权重。

## 抠图与配色

打开网页后点「抠图与配色」，或访问 http://127.0.0.1:8652/?tool=cutout#scarf 查看蓝色围巾示例。检测到一人时优先显示上衣。点左袖或右袖都会选中模型标为上衣的全部可见部分。左图保留选区原色并压暗其余部分，右侧棋盘格表示透明，例如围巾遮住上衣的位置。模型按类别区分服饰，可能将同属上衣的叠穿衣物合在一起。检测到零人或多人时，点击选取相连区域，类别菜单可提取全图同类像素。

页面从原始照片的选区提取三个常见 RGB 色组，显示各自的平均色及像素占比。试色保留相对明暗，可随时恢复原色。点击「下载透明 PNG」将按选区边界裁切并导出当前预览。抠图优先使用复核后的掩码，待确认区域不参与提取。示例图片及其改编沿用各自的使用条件。

## 围巾误判复核

示例和上传图片共用同一种对照方式。分界线左侧始终显示未经标注的输入照片，右侧按当前按钮显示模型预测、人物轮廓或复核结果。点「单独看原图」可打开整张照片。选择 **飞行服** 或 **蓝色围巾**，在「模型预测」和「围巾复核」间切换，即可在同一位置比较复核前后的变化。紫色表示模型标为围巾的区域，复核图中的黄色斜线表示待人工确认。右栏同步切换统计口径。

SegFormer 提出围巾候选时，系统按八邻域把区域分开，取带上下文的原图局部，使用 [TinyCLIP](https://huggingface.co/wkcn/TinyCLIP-ViT-8M-16-Text-3M-YFCC15M) 比较织物围巾、硬质头盔颈环、衣领、项链与领带五个文本描述。围巾的相似度分数须高于其他描述至少 1.0 才保留。小于 64 像素或缺乏支持的候选进入待确认。这些分数用于比较描述，未经概率校准。首次遇到围巾候选需联网下载约 94 MB 的复核权重，后续可使用缓存。复核无法运行时界面会显示原因并提供原始结果。

| 样图 | 原判围巾像素 | 复核保留 | 待人工确认 |
|---|---:|---:|---:|
| 飞行服 | 12,690 | 0 | 12,690 |
| 蓝色围巾 | 22,488 | 22,488 | 0 |

这是一组正反例演示，无法据此估计整体准确率。复核只处理原模型已提出的围巾候选。命令行和网页使用同一推理流程。含候选的输出目录多出 reviewed.jpg 和 reviewed_labels.png。后者的 255 表示待确认，其余像素沿用原编号。metrics.json 的 scarf_review 字段记录各区域的数量、位置和分数，基线字段保留原意。

## 环境与安装

已在 Windows、Python 3.12.10、PyTorch 2.8.0 CPU、Torchvision 0.23.0、Transformers 4.55.4 上运行。建议使用独立环境。以下为 Windows PowerShell 命令，在仓库根目录执行。

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install torch==2.8.0 torchvision==0.23.0 --index-url https://download.pytorch.org/whl/cpu
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe demo.py examples/uniform.jpg
```

macOS/Linux 将上述解释器路径替换为 .venv/bin/python。首次运行需下载模型，之后可使用本机缓存。Torchvision 的两个权重位于 torch.hub.get_dir() 下的 checkpoints 目录。服饰分支默认从 [Hugging Face 模型库](https://huggingface.co/mattmdjaga/segformer_b2_clothes/tree/584abc1e1d260e23c0fc627c5217a09b2b461046) 加载固定版本。也可下载同一版本的 config.json、preprocessor_config.json、model.safetensors 到本地文件夹，通过 --clothes-model 指定。大型预训练权重从模型来源下载，课程训练的小型分类层已纳入仓库。

## 运行

```powershell
.\.venv\Scripts\python.exe demo.py examples --out results
.\.venv\Scripts\python.exe demo.py examples/runway.jpg --threshold 0.85 --out results_085
.\.venv\Scripts\python.exe demo.py examples --clothes-model C:\models\segformer_b2_clothes
```

第一条处理含围巾验证图在内的全部样图，第二条仅改变检测框筛选阈值。默认阈值为 0.70，支持 JPEG、PNG 和 WebP。设备默认为 CPU，安装兼容的 CUDA 版 PyTorch 后可用 --device cuda。读取时按 EXIF 转正，长边最大 1600 像素，输出框与掩码均对应这张工作图。目录模式要求文件主名各不相同。

## 输出与读图

每个输入对应 results/<文件主名>/。overlay.jpg 可直接展示。comparison.jpg 从左至右为原图、目标框加 DeepLabV3 人物掩码、同一组目标框加 SegFormer 服饰掩码。黄色框上的数值是检测分数。person.png 中白色表示人物；labels.png 保留 0–17 的原始类别编号，可查 metrics.json 的 id2label。前景颜色使用 50% 透明度，只覆盖衣物与配饰。少量孤立像素也进入记录。

| 样图 | 人物框 | 配饰框 | 人物像素占全图 | 服饰像素占全图 |
|---|---:|---|---:|---:|
| 时装秀队列 | 10 | 手袋 1 | 51.96% | 18.28% |
| 海军制服 | 1 | 领带 1 | 59.19% | 44.57% |
| 飞行服 | 1 | 无 | 43.92% | 33.74% |

以上为三张样图的预测输出。面积比例描述模型着色范围。样图没有人工真值，不能据此报告准确率或 IoU。

### 时装秀队列

![时装秀队列对照](results/runway/comparison.jpg)

### 海军制服

![制服对照](results/uniform/comparison.jpg)

### 飞行服

![飞行服对照](results/flight/comparison.jpg)

## 样图来源与使用条件

- **scarf.jpg** — megan leetz，[Woman wearing a Scarf](https://commons.wikimedia.org/wiki/File:Woman_wearing_a_Scarf.jpg)，[CC BY 2.0](https://creativecommons.org/licenses/by/2.0/)。本项目缩放并转存照片，结果图增加模型标注。

- **runway.jpg** — Noura Alswailem，[Fashion Shows.jpg](https://commons.wikimedia.org/wiki/File:Fashion_Shows.jpg)，[CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/)。示例经过 JPEG 转存，带框、着色及并排对照的改编图沿用同一许可。
- **uniform.jpg** — 美国海军格蕾丝·霍珀官方肖像，美国联邦政府作品。图像副本来自 [Matplotlib 样例数据](https://github.com/matplotlib/matplotlib/blob/v3.10.0/lib/matplotlib/mpl-data/sample_data/grace_hopper.jpg)，本项目转存为 JPEG 并生成标注叠图。
- **flight.jpg** — NASA 宇航员 Eileen Collins 肖像，来自 [scikit-image astronaut](https://scikit-image.org/docs/stable/api/skimage.data.html#skimage.data.astronaut)（公有领域），使用 [v0.24.0 样图](https://github.com/scikit-image/scikit-image/blob/v0.24.0/skimage/data/astronaut.png) 转存，结果图含模型着色与检测框。

## 模型资料

[Torchvision Faster R-CNN](https://docs.pytorch.org/vision/0.23/models/generated/torchvision.models.detection.fasterrcnn_resnet50_fpn.html) · [Torchvision DeepLabV3](https://docs.pytorch.org/vision/0.23/models/generated/torchvision.models.segmentation.deeplabv3_resnet50.html) · [服饰解析模型卡](https://huggingface.co/mattmdjaga/segformer_b2_clothes)。模型与样图使用条件分别见各自来源。
