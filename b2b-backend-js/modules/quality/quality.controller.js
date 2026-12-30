export const analyze = async (req, res) => {
    try {
        const { imageBase64 } = req.body;
        if (!imageBase64) {
            return res.status(400).json({ success: false, message: 'no photo' });
        }

        // 1. Clean the base64 string of any line breaks or spaces that React Native might have added
        const cleanBase64 = imageBase64.replace(/\s+/g, '');
        const imageUrl = cleanBase64.startsWith('data:image') 
            ? cleanBase64 
            : `data:image/jpeg;base64,${cleanBase64}`;
        
        const systemPrompt = `You are an expert Indian Mandi agricultural quality inspector. Analyze the grain sample in this image.
        Evaluate it based on standard Fair Average Quality (FAQ) norms.
        Return strictly a raw JSON object. Do not include markdown formatting, backticks, or conversational text. Do not use ranges like 5-10. If a value is zero, use the number 0.
        Use this exact structure:
        {
        "overall_purity_score": <number 0-100>,
        "estimated_moisture": "<'Optimal (Below 12%)' or 'High'>",
        "foreign_matter_percentage": <number 0-100 estimating stones, mud, or husk>,
        "damaged_broken_percentage": <number 0-100 estimating shriveled or broken grains>,
        "mandi_grade": "<'FAQ (Fair Average Quality)', 'URS (Under Relaxed Specifications)', or 'Reject'>",
        "visual_observations": ["<string detailing grain size>", "<string detailing color and shine>"],
        "price_impact": "<Short advice on how these metrics should affect the negotiation price>"
        }`;
        
        // 2. Bypass the Hugging Face SDK and use native fetch to hit the open Qwen2.5 model
        const hfResponse = await fetch('https://router.huggingface.co/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${process.env.HUGGINGFACE_API_KEY}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                model: "Qwen/Qwen2.5-VL-7B-Instruct", 
                messages: [
                    {
                        role: "user",
                        content: [
                            { type: 'text', text: systemPrompt },
                            { type: 'image_url', image_url: { url: imageUrl } }
                        ]
                    }
                ],
                max_tokens: 300
            })
        });

        // 3. If HF rejects it, print the raw text of the rejection so it stops hiding it
        if (!hfResponse.ok) {
            const errorText = await hfResponse.text();
            console.error("❌ EXACT HUGGING FACE ERROR:", errorText);
            return res.status(500).json({ success: false, message: 'HF API Rejected the request' });
        }

        const data = await hfResponse.json();
        let aiRes = data.choices[0].message.content.trim();
        
        const startIndex = aiRes.indexOf('{');
        const endIndex = aiRes.lastIndexOf('}');
        if (startIndex !== -1 && endIndex !== -1) {
            aiRes = aiRes.substring(startIndex, endIndex + 1);
        }
        
        aiRes = aiRes.replace(/```json/gi, '').replace(/```/gi, '').trim();
        
        const qualityData = JSON.parse(aiRes);
        return res.status(200).json({ success: true, data: qualityData });

    } catch (error) {
        console.error("Quality Analysis Error:", error.message || error);
        return res.status(500).json({ success: false, message: 'failed' });
    }
}