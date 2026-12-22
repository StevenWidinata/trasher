# Test report: convnextv2_nano

Model `convnextv2_nano.fcmae_ft_in22k_in1k`, 14.99M parameters, input 224px.
Scored on 1532 held-out photos the model never saw in training.

- Accuracy: **97.3%** (with flip test-time augmentation: 97.7%)
- At the app's 0.6 confidence floor it sorts 98.6% of items on its own, and is right 98.4% of those times. The rest are handed to the person.

| Truck | Precision | Recall | F1 | Test photos |
| --- | ---: | ---: | ---: | ---: |
| Organic | 99.0% | 97.0% | 98.0% | 99 |
| Plastic | 96.1% | 95.6% | 95.8% | 180 |
| Paper | 98.1% | 97.8% | 97.9% | 314 |
| Glass | 96.1% | 97.9% | 97.0% | 280 |
| Metal | 94.1% | 97.0% | 95.5% | 99 |
| E-waste & hazardous | 99.2% | 98.7% | 99.0% | 239 |
| Residual | 99.1% | 98.1% | 98.6% | 321 |

| Source | Accuracy |
| --- | ---: |
| garbage | 97.5% |
| trashnet | 100.0% |
| ewaste | 98.6% |

![Confusion matrix](confusion.png)
