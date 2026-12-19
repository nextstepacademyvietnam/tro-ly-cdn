# Nhật ký thay đổi

Mỗi bản phát hành một mục. Mục của bản mới nhất hiện cho người dùng trong app khi có bản cập nhật,
nên viết bằng lời dễ hiểu, nói người dùng được gì. Đặt các thay đổi đang làm dưới **Chưa phát hành**;
lệnh `npm run release` sẽ đổi tiêu đề đó thành số bản kèm ngày.

Các nhóm dùng trong mỗi mục: `### Mới`, `### Sửa`, `### Lưu ý`. Bản có mục **Lưu ý** (việc người dùng
phải làm, hoặc thay đổi cần biết trước) thì thanh báo cập nhật trong app không cho ẩn.

## [Chưa phát hành]

## [0.8.1] - 2026-12-19

### Sửa
- **Nhắn lại khách trong vòng 3 ngày được rồi**: khách bạn gọi đích danh (tên, số điện thoại) thì trợ lý luôn lập kế hoạch, chỉ ghi chú nếu khách vừa nhận tin. Gửi theo nhóm, nhãn, bộ lọc thì vẫn bỏ người vừa nhận tin, nhưng thẻ kế hoạch có nút **Gửi cả những người này**. Vẫn chờ bạn duyệt rồi mới gửi.
- **Trợ lý báo đúng kết quả**: việc nào làm không được thì trợ lý nói rõ là chưa làm được và vì sao, không còn báo "đã lên nhiệm vụ" trong khi bị lỗi.
- **Thấy tin khách trích dẫn**: khách trả lời kèm một tin cũ thì Hộp thư hiện cả tin cũ đó, và trợ lý đọc được để trả lời đúng ý (áp dụng cho tin nhận từ bản này).
- Chữ đậm trong câu trả lời của trợ lý hiện đúng là chữ đậm, không còn dấu ** ở hai đầu; tin gửi qua Zalo thì bỏ dấu này.

## [0.8.0] - 2026-12-10

### Mới
- **Phím tắt trong Hộp thư** (máy tính): J / K chuyển xuống / lên hội thoại, / tới ô tìm, E sửa nháp, Ctrl + Enter gửi nháp.

### Sửa
- Ô nhập, ô tích và công tắc có viền rõ hơn, dễ nhận ra chỗ gõ, chỗ bật.
- Dùng phím Tab để đi giữa các nút giờ thấy rõ đang đứng ở nút nào.
- Trên điện thoại, nút bấm to hơn, dễ chạm trúng.
- Hỏi lại trước khi xoá, gỡ, ngắt kết nối giờ hiện ngay trong app thay cho hộp thoại của trình duyệt: nút ghi rõ việc sẽ làm, việc không hoàn tác được thì nút đỏ và con trỏ đứng sẵn ở nút Huỷ.
- Nhãn "chờ" trong Hộp thư đổi màu theo thời gian khách chờ: từ 15 phút màu vàng, từ 1 giờ màu đỏ, liếc là thấy ai cần trả lời trước.
- Chữ nhỏ nhất trong app to hơn một chút, dễ đọc hơn.
- Biểu tượng nhãn, nhóm, lịch gửi đồng bộ một kiểu, không còn lẫn emoji.
- **Trang Gửi tin gọn hơn**: việc cần bạn xử lý (lượt gửi lỗi, lỡ giờ, khách trả lời cần bạn, kế hoạch chờ duyệt) đứng đầu trang, mỗi việc một nút; phần còn lại xếp theo Hôm nay / Ngày mai / Sau đó. Các thao tác Sửa, Tạm dừng, Gửi ngay, Nhân bản, Huỷ, Xoá gom vào nút ⋯ của từng dòng.
- **Trang Tính cách chia thẻ**: nhãn Zalo và số hội thoại đang gắn hiện ngay đầu trang; Cài đặt, Danh tính, Kiến thức, Thời điểm, Chăm sóc, Luật an toàn mỗi phần một thẻ; nút Lưu luôn nằm ở đáy; khung chat thử luôn ở bên phải.
- **Mô hình AI cho biết trợ lý có đang chạy không**: đầu trang ghi đang dùng gói nào, kiểm lần cuối lúc nào, trả lời sau mấy giây, kèm nút Kiểm tra lại. Nút Lưu chỉ bấm được sau khi kiểm tra kết nối chạy được.

## [0.7.1] - 2026-12-05

### Mới
- **Gỡ máy** ở mục Công ty → Máy: xoá khỏi danh sách những máy cũ, máy đã cài lại hay đã thanh lý (VD cùng một laptop hiện hai lần vì từng nối công ty hai lần). Chỉ gỡ được máy đã tắt, không gỡ máy đang mở app; chủ máy, chủ công ty và quản lý mới gỡ được. Máy còn nick thuộc công ty thì app báo trước nick nào sẽ biến khỏi mục Công ty cùng quyền đã giao. Dữ liệu trên chính máy đó không bị đụng tới.

## [0.7.0] - 2026-12-05

### Mới
- **Mục Công ty ngay trong app** (chủ công ty và quản lý, khi máy đã nối công ty): không phải mở trang quản lý trên web nữa. Thẻ **Nick Zalo**: mỗi nick thuộc công ty ghi rõ đang chạy trên máy ai, ai có toàn quyền, ai được giao mức nào (Chỉ xem, Chăm khách, Quản trị nick) và tick từng việc được làm thêm (xem số điện thoại, lưu CRM, số liệu, xuất dữ liệu, sửa tính cách, lịch gửi); giao nick cho nhân viên, đổi mức, gỡ ngay tại chỗ. Thẻ **Thành viên**: tạo mã kết nối mời người mới (chép một chạm), thu hồi mã chưa dùng, đổi vai, khoá / mở khoá, gỡ khỏi công ty, chuyển quyền chủ. Thẻ **Máy**: các máy của công ty, của ai, nick nào, phiên bản, còn bật không. Luật quyền vẫn do máy chủ công ty kiểm như trang web cũ; trang web vẫn chạy để dự phòng.
- **Nhân viên vào công ty ngay ở màn đăng nhập máy dùng chung**: bấm "Đăng nhập bằng email công ty" → "Lần đầu vào? Nhập mã kết nối", dán mã quản lý gửi và email, nhập mã 6 số cùng tên là vào luôn, không cần cài app trên máy riêng. Mã của công ty khác, mã hết hạn hay đã thu hồi đều báo rõ.
- **Nút Nối lại khi máy mất kết nối với công ty**: phiên đăng nhập của máy hỏng (thường do máy ngủ đúng lúc làm mới phiên) thì Cài đặt → Doanh nghiệp hiện khung báo kèm nút **Nối lại**: app gửi mã mới về đúng email đã nối, nhập mã là xong. Không phải ngắt kết nối, không cần xin mã mời mới; nick và quyền đã giao giữ nguyên.

### Sửa
- Mất mạng lúc app làm mới phiên công ty không còn bị báo nhầm là "phiên hết hạn, hãy nối lại" (và không báo chủ qua Zalo nữa): app ghi là chưa kết nối được và tự thử lại ở lần đồng bộ sau.

## [0.6.0] - 2026-12-04

### Mới
- **Trợ lý** (mục mới trên menu, chỉ chủ và quản lý): trò chuyện với trợ lý như với một nhân viên. Hỏi "hôm nay thế nào", "có khách nào đang chờ chị không", "tuần này khách hay hỏi gì", "tìm các khách hỏi giá 7 ngày qua", "tóm tắt khách Trần Văn Nam": trợ lý tự xem số liệu, hộp thư, Insight, nhóm, nhãn rồi mới trả lời, không bịa số. Nhờ việc nhỏ bằng lời: gắn nhãn khách, thêm hỏi đáp / thông tin khuyến mãi cho tính cách, bật tắt chăm sóc, tạm dừng trợ lý, lưu khách vào CRM; việc đã làm hiện ngay trong chat và bấm **Hoàn tác** được. Dặn "nhớ là…" thì trợ lý nhớ lâu dài (xem và xoá ở **Trợ lý nhớ**). Một trợ lý làm việc trên mọi nick của máy. Lệnh gõ trong Zalo "Cloud của tôi" (mở đầu bằng "bot") đi vào cùng cuộc trò chuyện. Trợ lý **đọc được tính cách** của bot (vai trò, giọng, việc được / không được làm, hỏi đáp, thông tin có hạn) và **học việc qua trò chuyện**: bạn kể điều bot nên biết hay sửa cách bot trả lời, trợ lý đề xuất ghi vào đúng tầng (tầng 1 quy tắc, tầng 2 hỏi đáp lâu dài, tầng 3 thông tin có hạn), bạn đồng ý là ghi; hỏi "bot còn thiếu gì" thì trợ lý đối chiếu câu khách hay hỏi với kiến thức đã có và gợi ý app tự học để đề xuất.
- **Nhiệm vụ** (nay nằm trong mục Gửi tin, chỉ chủ và quản lý): giao việc nhắn cho một nhóm khách bằng lời ở trang Trợ lý, VD "nhắn từng người trong nhóm X hỏi cảm nhận về buổi học vừa rồi", "báo khoá mới cho các khách từng hỏi về khai giảng". Trợ lý lập kế hoạch: gửi cho ai (thành viên một nhóm, đăng vào nhóm, khách theo nhãn, khách lọc theo điều kiện như từng nhắc một từ khoá / im lặng lâu / đang chờ trả lời), bao nhiêu người, 2–3 tin mẫu (có {tên}, {xưng hô}), giờ bắt đầu. Bạn sửa tin mẫu, giờ chạy rồi bấm **Duyệt và chạy** (hoặc nói "duyệt" trong Zalo) — không có gì được gửi trước khi duyệt. Tin đi qua hàng chờ an toàn chung với nhắn riêng thành viên: cách nhau 45–120 giây, tối đa 100 tin/ngày mỗi nick, nghỉ 21:30–07:30; tự bỏ khách đã xin không nhận tin, khách đang tắt bot, khách vừa nhận tin nhiệm vụ khác trong 3 ngày. Khách trả lời thì trợ lý trò chuyện tiếp theo mục tiêu (kể cả khách chưa gắn tính cách), tối đa số lượt bạn đặt; khách muốn mua, hỏi tiền, khiếu nại thì chuyển bạn. Trợ lý tóm tắt phản hồi từng khách, báo ngay (chuông + Zalo) khi khách muốn mua, chê, khiếu nại hay có câu hỏi; hết số ngày chờ thì tự viết báo cáo (gửi, trả lời, tỉ lệ, khách nói gì, ai cần bạn, đề xuất bước tiếp). Trang Nhiệm vụ có thanh tiến độ, bảng người nhận kèm phản hồi, nút Tạm dừng / Chạy tiếp / Kết thúc Gửi được cả cho một hay vài khách cụ thể theo tên hoặc số điện thoại (số chưa có trong Hộp thư thì app tìm Zalo theo số, tối đa 10 số/giờ). Trang Hôm nay có thẻ **Nhiệm vụ** (tiến độ, kế hoạch chờ duyệt, số khách cần bạn).
- **Trợ lý gộp với Tính cách, nhiều đoạn chat, gửi file**: mục **Trợ lý** giờ có 2 thẻ. **Trò chuyện** chia 3 cột: các đoạn chat (bấm **Đoạn chat mới**, đổi tên, xoá; lệnh từ Zalo, đề xuất buổi sáng, báo cáo nhiệm vụ mỗi loại một đoạn riêng; điều trợ lý nhớ dùng chung), khung chat gửi kèm được PDF, Word (.docx), txt (bấm kẹp giấy hoặc kéo thả), và cột **Bot trả lời khách** (chọn tính cách, thả file vào là lưu làm tài liệu, thanh dung lượng tài liệu khuyên dùng, thêm / xoá hỏi đáp và thông tin có hạn ngay tại chỗ, **Thử làm khách**). Gửi file cho trợ lý thì trợ lý đọc, tóm tắt, chỉ ra chỗ mâu thuẫn với kiến thức cũ và đề xuất lưu vào đúng tầng dưới dạng danh sách có ô tick; chỉ những mục bạn chọn mới được lưu, hoàn tác được. Thẻ **Tính cách bot** là trang chỉnh tính cách đầy đủ như trước; khung "Tối ưu với AI" thay bằng nút **Nhờ trợ lý sửa**. Nhân viên được giao ô sửa tính cách (không phải quản lý) vẫn thấy mục Tính cách như cũ. Trên điện thoại, cột đoạn chat và cột bot mở bằng nút ở đầu khung chat.
- **Đề xuất việc mỗi sáng**: 8:00 mỗi ngày trợ lý xem tình hình (khách chờ, khách tới lượt chăm sóc, chủ đề khách nhắc tăng, khách im lặng lâu, nhóm lâu không tương tác, nhiệm vụ vừa xong) và đề xuất tối đa 3 việc nên làm, hiện ở trang Trợ lý và nhắn lên Zalo Cloud của tôi. Bấm **Làm việc này** (hoặc nhắn "bot làm việc 1") là trợ lý lập kế hoạch để bạn duyệt. Muốn xem ngay thì bấm **Đề xuất việc hôm nay** ở trang Trợ lý.
- **Gộp Lịch gửi và Nhiệm vụ thành một mục Gửi tin**: mọi tin gửi chủ động cho khách và nhóm nằm một chỗ, lọc theo Đang chạy / Chờ duyệt / Định kỳ / Đã xong. Nút **Gửi tin mới** cho chọn: nhờ trợ lý (gửi một lần, theo dõi khách phản hồi) hoặc tự tạo lịch (lặp lại được). Thẻ trong danh sách giờ căn đều, tên dài không còn đẩy lệch.
- **Chấm điểm tiềm năng khách**: mỗi khách chat riêng được chấm điểm theo tín hiệu (chia sẻ nỗi đau, nói mong muốn, hỏi giá / lịch học, hỏi cách thanh toán, trả lời tin chăm sóc, nhắn lại nhiều ngày, đã xem video, làm khảo sát, đến workshop, nêu lý do chưa mua) và xếp vào 5 mức: Chưa tiềm năng, Tiềm năng, Rất tiềm năng, Sẵn sàng mua, Đã mua (thêm Không phù hợp). Phần lớn app tự nhận (từ Insight và tin khách nhắn); việc app không thấy được thì tick tay ở cột thông tin khách. Hộp thư có nhãn màu theo mức và bộ lọc theo mức; cột thông tin khách ghi rõ vì sao được chấm (kèm câu khách nói). Trang Hôm nay có thẻ **Khách vừa nóng lên**; khách lên Sẵn sàng mua thì app báo qua chuông và Zalo Cloud. Khách im quá 30 ngày điểm giảm dần. Sửa điểm từng tín hiệu và ngưỡng các mức ở **Cài đặt → Chấm điểm khách**.
- **Trợ lý hiểu mức tiềm năng khách**: hỏi "tuần này có bao nhiêu khách nóng", "khách nào sắp mua, vì sao" thì trợ lý đọc điểm thật của từng khách, kể tên kèm lý do (câu khách đã nói) và khách vừa lên mức trong N ngày; tóm tắt một khách cũng kèm mức và điểm. Giao việc theo mức bằng lời, VD "nhắn hỏi thăm những khách Rất tiềm năng chưa mua": trợ lý lập nhiệm vụ gửi tới đúng các khách ở mức đó, chờ bạn duyệt như mọi nhiệm vụ (không bao giờ nhắn khách Không phù hợp). **Cài đặt → Chấm điểm khách → Hiện mức trên Zalo** (tắt sẵn): bật thì app gắn nhãn Zalo "🌱 Tiềm năng", "⭐ Rất tiềm năng", "🔥 Sẵn sàng mua", "✅ Đã mua" theo mức từng khách, mức đổi thì nhãn đổi, nhân viên thấy ngay trên điện thoại; gắn dần vài khách mỗi phút cho Zalo khỏi chặn; nhãn trùng tên nhãn tính cách thì không bật được.
- **Đọc được PDF ảnh chụp (bản scan)**: trước đây tải PDF dạng ảnh lên Trợ lý hay Tính cách bot thì app báo không có chữ để đọc. Giờ app nhờ máy AI nhìn từng trang và chép lại nguyên văn chữ (tiếng Việt có dấu, bảng giữ theo hàng), mất vài chục giây. Cần dùng gói Claude hoặc Claude API; máy ChatGPT chưa đọc được PDF ảnh, app sẽ báo rõ.

### Sửa
- **Bấm "Cho trợ lý trả lời tiếp" ở khung "Chờ người thật" mà bot không trả lời**: nút này trước chỉ bật lại trợ lý, bot chờ khách nhắn tin sau mới trả lời (khác nút cùng tên ở khung "Bạn vừa nhắn tay"). Giờ cả hai nút đều cho trợ lý trả lời luôn tin khách đang chờ: lấy tin mới nhất trợ lý đọc được (bỏ qua tin thoại, video — thường là lý do bot chuyển người), kể cả khi tin đã quá 10 phút.
- **Máy mất kết nối với công ty mà không ai biết**: phiên đăng nhập doanh nghiệp hỏng (thường do máy tắt / ngủ đúng lúc đang làm mới phiên) trước chỉ ghi lỗi vào nhật ký; giờ app báo một lần qua chuông và Zalo Cloud, kèm cách nối lại.
- **Tin nhắn lúc mất kết nối không vào hộp thư**: mạng rớt, máy ngủ hay app tắt rồi bật lại, trước đây tin khách nhắn trong khoảng đó bị mất khỏi app. Giờ mỗi lần nối Zalo, app xin Zalo gửi bù các tin sau tin cuối cùng đã lưu (cả chat riêng lẫn nhóm), đúng giờ khách gửi. Tin bù còn mới (trong 10 phút) trợ lý trả lời như thường; tin cũ hơn chỉ hiện ở Hộp thư để bạn xử lý, tránh trợ lý trả lời khách sau vài tiếng.
- **Cập nhật xong bị kẹt ở hộp "Phiên bản"** không đóng được: trang không tự tải lại khi bản mới đã chạy. Giờ trang tự tải lại ngay khi bản mới lên (chậm nhất sau 3 phút). Lưu ý: lần cập nhật lên bản này vẫn chạy trang cũ, nếu kẹt thì tải lại trang (F5).
- **Màn đăng nhập bị tràn** khi có nút đăng nhập bằng email công ty (tên công ty dài): nút tự xuống dòng, khung không bị kéo rộng.
- **Tải file lên Trợ lý báo "Failed to fetch"**: file trên 10 MB (ebook nhiều ảnh) bị từ chối mà không nói lý do. Giờ mỗi file tối đa 50 MB; file quá nặng được báo rõ dung lượng ngay khi chọn. Chọn nhiều file một lúc thì file lỗi không làm hỏng các file còn lại, lỗi ghi kèm tên file. Mất kết nối tới app (app đang khởi động lại) cũng báo bằng lời dễ hiểu thay cho "Failed to fetch".

## [0.5.0] - 2026-12-01

### Mới
- **Bản doanh nghiệp: phân quyền theo nick Zalo.** Máy đã nối công ty: ở **Cài đặt → Doanh nghiệp** bật **Thuộc công ty** cho nick dùng việc công ty. Nhân viên vào app trên máy đó bằng **email công ty** (nhận mã 6 số), chỉ thấy nick được giao, theo mức: **Chỉ xem**, **Chăm khách** (trả lời, duyệt nháp, gắn nhãn, CRM) hoặc **Quản trị nick** (tính cách, lịch gửi, nhóm). Cài đặt của máy chỉ chủ máy đổi được. Hộp thư ghi tên nhân viên đã gửi tin, duyệt nháp.
- **Phân quyền chi tiết kiểu Pancake** (trang quản lý → Nick Zalo): ngoài mức, mỗi người trên mỗi nick có sáu việc bật / tắt riêng: **Xem SĐT khách**, **Lưu CRM**, **Xem số liệu**, **Xuất dữ liệu**, **Sửa tính cách**, **Lịch gửi & nhóm** (bấm là lưu). Tắt **Xem SĐT** thì app che số điện thoại khách (VD 091••••678) ở mọi chỗ trên nick đó. Nút **+ Thêm người** giao nick cho người trong công ty hoặc tạo mã kết nối mời người mới. Trang **Thành viên** có nút **Khoá**: tạm chặn một người (không vào được app lẫn trang quản lý) mà không phải gỡ quyền; mở khoá là dùng lại như cũ. Công ty tự dựng Supabase riêng: chạy thêm các file `0003` đến `0006` trong `org/supabase/migrations` (xem `org/README.md`).
- **Mở từ xa** (Cài đặt → Doanh nghiệp): mở app trên máy này từ điện thoại hay máy khác qua Cloudflare Tunnel, không cần mở cổng modem. Ai mở cũng phải đăng nhập (email công ty hoặc mật khẩu máy); xem được nhật ký đăng nhập từ xa. Dùng địa chỉ tạm (không cần tài khoản) hoặc địa chỉ cố định của công ty.
- Bạn nhắn tay cho khách thì trợ lý tạm nhường hội thoại đó (30 phút, trong nhóm 5 phút). Giờ trong lúc nhường, khung hội thoại ở Hộp thư có thẻ **"Bạn đang trả lời khách"** với nút **Cho trợ lý trả lời tiếp**: bấm là trợ lý trả lời lại ngay, không phải chờ hết giờ. Khách vừa nhắn mà chưa ai trả lời thì trợ lý trả lời luôn tin đó. Bạn nhắn tay lần nữa thì trợ lý lại nhường như thường.

## [0.4.0] - 2026-11-30

### Mới
- **Insight khách hàng** (mục mới trên menu): trợ lý tự đọc chat riêng với khách (đợi khách nhắn xong 30 phút, tối đa 120 hội thoại cần AI mỗi ngày; chọn đọc lùi 1, 2, 7 hoặc 30 ngày) và ghi lại nỗi đau, mong muốn, lý do chưa mua, câu hỏi hay gặp, lời khen, lời chê, đối thủ được nhắc, mỗi ý kèm **câu nguyên văn của khách**. App đối chiếu câu trích với tin gốc, câu nào không khớp bị loại. Hội thoại chỉ có tin bên mình gửi đi (VD tin gửi hàng loạt) được bỏ qua ngay, không tốn lượt AI. Ý giống nhau gom thành chủ đề, đếm theo số khách, so với kỳ trước, đánh dấu chủ đề **mới nổi** và tỉ lệ đã mua của khách nhắc chủ đề đó. Xem theo Hôm nay, 2 ngày, 7, 30, 90 ngày hoặc tự chọn ngày. Tab **Dashboard**: biểu đồ khách chia sẻ theo ngày, theo loại ý (bấm để lọc), tình trạng mua, bảng chủ đề sắp xếp được (bấm một dòng để xem câu khách nói). Bấm **Tạo đánh giá của AI** để AI viết bức tranh chung, insight chính, điểm đáng lo, so sánh khách đã mua và chưa mua, đề xuất hành động. **Xuất báo cáo** ra PDF (đánh giá của AI + toàn bộ câu nguyên văn theo chủ đề) hoặc Excel (mỗi dòng một câu khách nói), chọn ẩn tên khách khi gửi ra ngoài. Chat với đồng nghiệp, người nhà không bị tính. Tắt được bằng công tắc trên trang.
- **Nhắn riêng từng thành viên của nhóm**: ở Nhóm Zalo, mở một nhóm và bấm **Nhắn riêng cả nhóm**; hoặc trong form Lịch gửi, tìm nhóm rồi chọn **Nhắn riêng từng thành viên**. Mỗi thành viên nhận một tin riêng (dùng được biến {tên}, {xưng hô}, kèm ảnh, hoặc để AI viết mỗi lượt và tự gửi), gửi một lần hoặc lặp theo lịch. Danh sách thành viên lấy lúc đến giờ, bỏ qua chính nick này và người đã xin không nhận tin. Để nick không bị Zalo khoá: mỗi tin cách nhau 45–120 giây, tối đa 100 người mỗi ngày, không gửi 21:30–07:30, nhóm đông thì gửi trong nhiều ngày. Danh sách lịch hiện tiến độ (đã gửi / còn chờ / lỗi), có nút **Xem người nhận** và **Dừng gửi**.
- **Nhóm Zalo → Chào mừng → Nhật ký gửi**: lời chào đang chờ gửi (trong nhóm hoặc riêng) có nút **Huỷ** ngay cạnh, bấm là tin đó không được gửi.
- **Trợ lý xem được ảnh và đọc được file khách gửi**: khách gửi ảnh (sản phẩm, ảnh chụp màn hình, hoá đơn) hay file PDF, Word (.docx), txt, csv, trợ lý đọc rồi trả lời đúng điều khách hỏi, thay vì chỉ thấy "[Ảnh]" và chuyển cho bạn như trước. Dùng được với gói Claude, gói ChatGPT và API key (model không xem được ảnh thì trợ lý vẫn biết khách có gửi ảnh). Ảnh chuyển khoản, biên lai, chứng từ thanh toán: trợ lý không xác nhận đã nhận tiền mà chuyển cho bạn kiểm tra. Trong nhóm, trợ lý chỉ xem ảnh, file khi được gọi. Hộp thư hiện ảnh thu nhỏ (bấm mở to) và tên file kèm trạng thái đã đọc được chưa. Ảnh, file tải về máy giữ 30 ngày; ảnh trên 5 MB, file trên 50 MB (file lớn chỉ đọc phần đầu, khoảng 12.000 ký tự), file Excel và tin thoại, video chưa đọc được.

## [0.3.0] - 2026-11-20

### Mới
- **Giao diện gọn lại**: menu còn Hôm nay · Hộp thư · Lịch gửi · Nhóm Zalo · Tính cách · Cài đặt. Mở app là vào **Hôm nay**: danh sách việc cần bạn (khách cần người thật, nháp chờ duyệt, khách chờ lâu), khách tới lượt chăm sóc và lịch gửi còn lại trong ngày, bấm là mở đúng hội thoại. **Hộp thư** có ba tab Cần xử lý / Chăm sóc / Tất cả (Chăm sóc trước là mục riêng). Cột thông tin bên phải xếp theo việc hay dùng khi đang chat: nhãn trợ lý, gọi là, chăm sóc, CRM, lịch gửi; chi tiết hội thoại thu gọn. **Cài đặt** gom một trang năm tab: Kết nối Zalo, Giới hạn & an toàn, Báo cáo & admin, Mô hình AI, Doanh nghiệp. Từ gọi trợ lý trong nhóm chuyển sang trang **Nhóm Zalo**. Form lên lịch chia ba bước (Gửi tới ai, Nội dung, Khi nào), tên lịch, @All và mức độ nằm trong "Tuỳ chọn thêm". Đường dẫn cũ (`?trang=accounts`, `?trang=chamsoc`…) vẫn mở đúng chỗ mới.
- **Giới hạn tin trợ lý tự gửi: tự chỉnh theo từng nick**: Cài đặt → Giới hạn & an toàn có thẻ "Giới hạn tin trợ lý tự gửi". Mặc định chat riêng 6 tin/giờ, 15 tin/ngày mỗi khách; nhóm 6 tin/giờ mỗi người hỏi, cả nhóm 20 tin/giờ và 60 tin/ngày, tự trả lời (không ai gọi) 4 tin/giờ. Chỉnh từng ô, bấm "Về mặc định" để quay lại. Trước đây nhóm cũng chỉ được 6 tin/giờ như chat riêng nên nhóm đông người hỏi là trợ lý dừng.
- **Nhóm Zalo: gọi trợ lý không cần tag**: gõ "admin ơi", "ad ơi", "trợ lý ơi", "bot ơi", "BTC ơi" (có dấu hay không dấu) trong nhóm cũng tính là gọi trợ lý; sửa danh sách từ gọi ở trang Nhóm Zalo. Người vừa được trợ lý trả lời hỏi tiếp trong 10 phút thì không cần gọi lại. Tin đang tag hoặc trả lời người khác thì trợ lý không chen vào.
- **Nhóm Zalo: trợ lý tự trả lời câu hỏi**: trong Hộp thư, mở một nhóm → khung thông tin → tích "Tự trả lời câu hỏi trong nhóm". Trợ lý đọc mọi tin, chỉ trả lời câu hỏi chung mà tài liệu trả lời được (tối đa 4 tin/giờ mỗi nhóm); chuyện trò, câu hỏi dành cho người khác, chuyện tiền thì im lặng. Nhóm không bật thì vẫn chỉ trả lời khi được tag hoặc được trả lời vào tin. Bạn nhắn tay trong nhóm giờ chỉ làm trợ lý nhường 5 phút (trước là 30 phút); chat riêng vẫn 30 phút.
- **Lịch gửi do AI soạn**: ở mục Nội dung của lịch chọn "AI viết mới mỗi lượt", nhập chủ đề (VD mỗi sáng một mẹo bán hàng cho nhóm). Đến giờ AI viết một tin mới theo tính cách và tài liệu đã chọn, không lặp các tin đã gửi. Chế độ "chờ duyệt" đưa tin vào Cần xử lý của từng hội thoại, duyệt rồi mới gửi (giữ @All và mức độ); chế độ "tự gửi" gửi luôn. Lịch sử lượt gửi hiện nguyên văn tin AI đã viết.
- **Lịch gửi: tag tất cả và mức độ tin**: khi lên lịch gửi vào nhóm, tích "Tag tất cả mọi người" để thêm @All ở đầu tin (cả nhóm nhận thông báo). Chọn mức độ Thường / Quan trọng / Khẩn cấp để Zalo gắn nhãn lên tin. Danh sách lịch hiện nhãn @All và mức độ.
- **Bản doanh nghiệp (đợt 1)**: Cài đặt → **Doanh nghiệp** nối app trên máy với công ty (dán mã kết nối quản lý gửi, nhập email, nhập mã xác nhận). Công ty dùng Supabase và trang quản lý riêng (thư mục `org/`, chạy trên Vercel): tạo công ty, mời nhân viên, xem máy và nick Zalo đang chạy. Tin nhắn khách vẫn chỉ nằm trên máy. Dùng một mình thì không cần nối. Hướng dẫn cài ở `org/README.md`. Ba vai: chủ công ty, quản lý, nhân viên kinh doanh; bảng "Vai trò và quyền" ở trang Thành viên, chủ công ty chuyển được quyền chủ cho người khác.
- **Admin ra lệnh qua Zalo**: thêm người làm admin ở Cài đặt → **Báo cáo & admin** (chọn từ Hộp thư). Admin nhắn riêng cho nick bot bằng lời tự nhiên để thêm khuyến mãi, lịch khai giảng (có hạn), câu hỏi đáp; tạm dừng hoặc bật lại trợ lý, bật tắt chăm sóc; hỏi số liệu, tóm tắt một khách; gắn nhãn cho khách. Bot hỏi lại khi lệnh chưa rõ (VD có nhiều tính cách), trả lời rõ đã làm gì, gõ "hoàn tác" để huỷ. Chính nick bot ra lệnh trong "Cloud của tôi" bằng cách mở đầu tin bằng "bot" hoặc "/". Bot không gửi tin cho khách theo lệnh admin.
- **Báo cáo định kỳ**: đặt lịch hằng ngày hoặc hằng tuần (chọn thứ, giờ), chọn người nhận (Cloud của tôi, các admin) và chỉ số (tin khách, khách mới, tin trợ lý gửi, thời gian phản hồi, tỉ lệ nháp dùng nguyên văn, nháp chờ, khách chờ lâu, chờ người thật, chăm sóc, nhóm Zalo, CRM). Có xem trước và gửi ngay. Tóm tắt 17:30 cũ chuyển thành một báo cáo hằng ngày, sửa được.
- **Khách chờ lâu**: khách nhắn riêng mà chưa ai trả lời quá 30 phút (kể cả khách chưa gắn nhãn) hiện trong **Cần xử lý**, kèm thời gian đã chờ. Bấm **Nhờ trợ lý soạn** để có nháp trả lời ngay (chọn tính cách nếu khách chưa có nhãn), hoặc **Không cần trả lời**. Tin chỉ là nhãn dán, "ok", "cảm ơn" không tính.
- **Gợi ý gắn nhãn**: khách mới nhắn riêng chưa có nhãn trợ lý, app nhờ AI xem đó là khách của tính cách nào (người nhà, nội bộ, đối tác thì không gợi ý). Gợi ý hiện ở cột thông tin và thẻ khách chờ; bạn bấm **Gắn nhãn** mới gắn.
- **Học từ cách bạn trả lời**: mỗi lần bạn tự trả lời khách hoặc sửa nháp trợ lý, app ghi lại. Mỗi ngày (khi có đủ lượt mới) hoặc khi bấm **Tìm gợi ý** ở trang **Tính cách**, AI rút thành câu hỏi đáp; bạn duyệt (sửa được) thì thêm vào hỏi đáp của tính cách. Kèm số nháp 30 ngày qua: gửi nguyên văn, bạn sửa, bỏ.
- Zalo mất kết nối quá 10 phút thì chuông báo cho bạn, nối lại được thì báo đã nối lại.
- **Báo về Zalo của bạn**: trợ lý nhắn vào khung "Cloud của tôi" trên Zalo khi khách cần bạn trực tiếp, khi nháp chờ duyệt quá 15 phút, và gửi tóm tắt lúc 17:30 mỗi ngày (tin khách đến, trợ lý đã gửi, việc còn tồn). Từ 21:30 tới 7:30 không nhắn, sáng gửi gộp. Bật / tắt và gửi thử ở trang **Tài khoản Zalo**.
- Trợ lý **nhớ khách khi trả lời**: hồ sơ chăm sóc (giai đoạn, thông tin, đã trao đổi, nhu cầu) được đưa vào lúc soạn trả lời, không chỉ 30 tin gần nhất. Trợ lý vẫn không tự xác nhận thanh toán hay giữ chỗ.
- Tính cách để **Tự gửi**: một khách nhận quá 6 tin tự gửi trong 1 giờ hoặc 15 tin trong 24 giờ thì tin tiếp theo chuyển thành nháp chờ duyệt và chuông báo bạn, để hai bot không nhắn qua lại mãi và nick không bị Zalo hạn chế.
- **Chăm sóc khách chủ động**: bật trong trang **Tính cách**. Với mỗi khách chat riêng gắn nhãn tính cách đó, trợ lý đọc lại hội thoại, ghi **hồ sơ khách** (thông tin, những gì đã trao đổi, nhu cầu, giai đoạn) và đặt **lịch chăm sóc** tiếp theo: bao lâu một lần, ngày nào, lần tới cần làm gì, kèm lý do. Tới lịch, trợ lý **soạn sẵn tin chăm sóc** vào mục Cần xử lý để bạn duyệt rồi gửi, không tự gửi.
- Hộp thư, cột thông tin có thêm mục **Chăm sóc**: xem và sửa hồ sơ khách, đổi lịch (khoá để AI không tự đổi), tạm dừng, phân tích lại, xem lịch sử chăm sóc. Hộp thư có tab **Chăm sóc**: khách tới lượt hôm nay, sắp tới, tạm dừng, đã dừng.
- Trợ lý tự dừng chăm sóc người không phải khách (người nhà, nội bộ) và khách xin không nhận tin; không nhắn trong giờ yên lặng 21:30–07:30.
- **Nhóm Zalo → Thành viên nhắn riêng**: chọn một tính cách cho nhóm; ai trong nhóm nhắn riêng mà chưa có nhãn trợ lý sẽ được tự gắn nhãn Zalo của tính cách đó, trợ lý trả lời (và chăm sóc, nếu tính cách bật) luôn. Không đè nhãn có sẵn; người bạn đã gỡ nhãn thì không gắn lại.
- Chào riêng thành viên mới trong nhóm có thể **gửi kèm lời mời kết bạn** (bật / tắt được), người chặn tin từ người lạ vẫn nhận được lời mời.
- Trợ lý gọi khách đúng **anh**, **chị** theo giới tính trong hồ sơ Zalo của khách; chưa rõ giới tính thì gọi **bạn**. App không đoán giới tính từ tên.
- Hộp thư, cột **Khách** có thêm dòng **Gọi là**: xem trợ lý đang gọi khách thế nào, sai thì chọn lại (anh / chị / bạn), lựa chọn của bạn được giữ mãi.
- Bộ lọc Hộp thư thêm **Giới tính** (Nam, Nữ, Chưa rõ), chọn nhiều để lên lịch gửi riêng cho từng nhóm khách.
- Tin chào thành viên nhóm và lịch gửi tin có thêm biến **{xưng hô}** (và **{Xưng hô}** viết hoa đầu câu), **{tên}**: mỗi người nhận một tin gọi đúng anh, chị, bạn và đúng tên mình. Ô soạn lịch gửi có nút chèn biến và xem trước tin.

### Sửa
- Tin chào riêng (và tin trợ lý gửi) không còn bị ghi nhầm là bạn tự gõ tay. Trước đây khi Zalo báo lại tin nhanh hơn lệnh gửi, app tưởng bạn vừa nhắn nên trợ lý im 30 phút, khách trả lời lời chào mà không ai đáp.
- App không còn báo "Một tiến trình Trợ lý CDN khác đang giữ kết nối Zalo" sau khi bị tắt ngang rồi bật lại (máy cấp lại số tiến trình cũ cho chương trình khác). Khoá bỏ quên quá 2 phút được tự gỡ.
- Windows: app **tự bật lại** nếu bị tắt ngang hoặc treo (máy kiểm 5 phút một lần). Bấm "Tắt Trợ lý CDN" thì app nằm yên tới khi bạn mở lại. Bản cài từ trước: chạy lại file cài đặt để có phần này, dữ liệu giữ nguyên.
- Zalo **tự nối lại** khi rớt mạng hoặc máy vừa ngủ dậy (trước đây nằm im ở "Mất kết nối" tới khi bấm Kết nối lại, làm lỡ tin và lỡ lời chào nhóm). Người vào nhóm lúc mất kết nối vẫn được chào nếu chưa quá 24 giờ.
- Tải ảnh lớn (ảnh gốc điện thoại, ảnh thiết kế) cho lời chào và lịch gửi không còn lỗi: app tự thu nhỏ trước khi tải, có lỗi thì báo rõ.
- Số người vào nhóm không còn bị đếm trùng.

## [0.2.1] - 2026-11-11

### Sửa
- Bộ cài Windows không còn dừng ở bước 4 với lỗi "Unable to save shortcut" trên máy có thư mục tiếng Việt (VD: Màn hình nền OneDrive tên "Máy tính"). Ai đã gặp lỗi này: bấm đúp lại file cài đặt, dữ liệu giữ nguyên.

## [0.2.0] - 2026-11-11

### Mới
- Mục **Nhóm Zalo**: quét các nhóm nick trợ lý đang ở, chọn nhóm để theo dõi ai vào, ai rời (tự rời, bị mời ra, bị chặn), được ai thêm vào.
- Thống kê nhóm theo ngày, tuần, tháng: thành viên hiện tại, vào mới, rời, tăng ròng, cách vào nhóm, ai thêm nhiều người nhất, tỉ lệ ở lại sau 7 và 30 ngày. Xuất danh sách vào/rời ra file CSV mở bằng Excel.
- Luồng chào mừng thành viên mới: chào trong nhóm (gom người vào gần nhau thành một tin, tag tên) và chào riêng từng người (có giới hạn mỗi giờ, mỗi ngày và giờ yên lặng để Zalo không khoá nick).
- Số liệu nhóm tính từ lúc bật theo dõi (Zalo không lưu lịch sử vào, rời trước đó). Người vào, rời lúc app tắt được phát hiện khi đối chiếu lại danh sách, mỗi lần app bật và mỗi 6 giờ.
- Nút **Báo lỗi, góp ý** (biểu tượng con bọ ở góc dưới bên trái): viết góp ý, kèm ảnh chụp màn hình, thông tin máy, số liên hệ nếu muốn, gửi thẳng tới đội làm app.
- **Quên mật khẩu?** ở màn đăng nhập chỉ cách đặt lại ngay trên máy chạy app (Windows có sẵn mục trong menu Start).
- App tự báo khi có bản mới, xem được danh sách thay đổi ngay trong app.
- Cập nhật bằng một nút bấm: app tự sao lưu dữ liệu, cài bản mới, khởi động lại; bản mới không chạy được thì tự quay về bản cũ.
- Số phiên bản hiện ở chân thanh menu, bấm vào để kiểm tra bản mới.

## [0.1.0] - 2026-11-10

### Mới
- Kết nối nick Zalo cá nhân bằng mã QR, dùng nhiều tài khoản Zalo cùng lúc.
- Hộp thư 3 cột: việc cần xử lý, hội thoại, nhãn trợ lý và lịch gửi của từng khách.
- Tính cách trợ lý gắn với nhãn Zalo thật, hướng dẫn AI chia 4 tầng, AI soạn nháp chờ duyệt hoặc tự gửi.
- Lịch gửi tin cho nhiều người, kèm ảnh, lặp lại theo ngày, tuần, tháng.
- Nối AI bằng gói Claude, gói ChatGPT hoặc API key.
